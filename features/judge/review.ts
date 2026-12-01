import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { shotFile } from "./judge.ts";
import { readScenes, runFile } from "./llm.ts";
import { array, nullable, number, object, string } from "./parse.ts";

const savedShape = object({
  findings: array(object({ rule: string, cut: nullable(number), shot: nullable(number), message: string, evidence: string })),
});
type Saved = ReturnType<typeof savedShape>["findings"][number];
type Entry = { id: string; scene: string; cut: number | null; rule: string; message: string };
type Reviewed = { name: string; scene: string; cuts: number; findings: Saved[] };

const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const inScript = (value: unknown): string => JSON.stringify(value).replaceAll("<", "\\u003c");

const css = `
:root { --bg: #f6f7f9; --panel: #ffffff; --ink: #17202a; --muted: #5d6b78; --line: #d5dbe1; --accent: #0e7490;
  --right: #15803d; --wrong: #b91c1c; --trivial: #a16207; color-scheme: light; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #121820; --panel: #1a222b; --ink: #e6ebf0; --muted: #9aa7b3; --line: #3a4652; --accent: #4cc3d6;
    --right: #4ade80; --wrong: #f87171; --trivial: #facc15; color-scheme: dark; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.6 system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif; }
main { max-width: 1100px; margin: 0 auto; padding: 0 16px 64px; }
.top { position: sticky; top: 0; z-index: 1; background: var(--bg); border-bottom: 1px solid var(--line); padding: 12px 0; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
h1 { margin: 0; font-size: 20px; }
h2 { margin: 40px 0 4px; font-size: 19px; overflow-wrap: anywhere; }
h3 { margin: 24px 0 8px; font-size: 16px; color: var(--muted); }
p { margin: 0; }
.muted { color: var(--muted); font-size: 14px; }
.legend { margin: 12px 0 0; padding-left: 20px; color: var(--muted); font-size: 14px; }
button { font: inherit; color: var(--ink); background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 6px 14px; cursor: pointer; }
button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
#status:empty { display: none; }
#status { color: var(--wrong); font-size: 14px; }
.block { display: grid; gap: 12px; margin-bottom: 12px; }
@media (min-width: 760px) {
  .block.has-shot { grid-template-columns: minmax(0, 360px) minmax(0, 1fr); align-items: start; }
  .block.has-shot > .figure { position: sticky; top: 72px; }
}
.figure { display: grid; gap: 8px; min-width: 0; }
.figure summary { cursor: pointer; color: var(--accent); font-size: 14px; }
.shot img { display: block; width: 100%; max-width: 400px; height: auto; border: 1px solid var(--line); border-radius: 6px; }
.cards { display: grid; gap: 12px; min-width: 0; }
.card { display: grid; gap: 8px; background: var(--panel); border: 1px solid var(--line); border-left-width: 4px; border-radius: 8px; padding: 12px; overflow-wrap: anywhere; }
.card[data-answer="right"] { border-left-color: var(--right); }
.card[data-answer="wrong"] { border-left-color: var(--wrong); }
.card[data-answer="trivial"] { border-left-color: var(--trivial); }
.rule { font: 14px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--accent); }
.evidence { color: var(--muted); font-size: 14px; }
.answer { display: flex; flex-wrap: wrap; gap: 8px; border: 0; margin: 0; padding: 0; }
.answer label { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--line); border-radius: 999px; padding: 4px 12px; cursor: pointer; }
.answer label:has(input:checked) { border-color: var(--accent); font-weight: 600; }
textarea { width: 100%; font: inherit; font-size: 15px; color: var(--ink); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 6px 8px; }
details.strip { margin: 8px 0; }
details.strip summary { cursor: pointer; color: var(--accent); }
.thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; margin-top: 8px; }
.thumbs figure { margin: 0; }
.thumbs figcaption { color: var(--muted); font-size: 14px; }
`;

// Runs inside the page: main code embeds its source, so it must not reference anything outside its own body.
function wire(key: string): void {
  type Row = { id: string; scene: string; cut: number | null; rule: string; message: string };
  type Answer = { answer: string | null; note: string };
  const rows = JSON.parse(document.getElementById("data")?.textContent ?? "[]") as Row[];
  const status = document.getElementById("status");
  const progress = document.getElementById("progress");
  const tell = (text: string): void => {
    if (status !== null) status.textContent = text;
  };
  let answers: Record<string, Answer> = {};
  let stored = true;
  try {
    answers = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, Answer>;
  } catch (error) {
    stored = false;
    tell(`브라우저 저장소를 쓸 수 없어 답이 이 탭에만 남는다. 끝나면 내려받는다. (${String(error)})`);
  }
  const save = (): void => {
    if (!stored) return;
    try {
      localStorage.setItem(key, JSON.stringify(answers));
    } catch (error) {
      stored = false;
      tell(`답을 브라우저 저장소에 쓰지 못했다. 끝나면 내려받는다. (${String(error)})`);
    }
  };
  const count = (): void => {
    const done = rows.filter((r) => typeof answers[r.id]?.answer === "string").length;
    if (progress !== null) progress.textContent = `답한 지적 ${done} / ${rows.length}`;
  };
  for (const card of Array.from(document.querySelectorAll<HTMLElement>("article.card"))) {
    const row = rows[Number(card.dataset["i"])];
    const note = card.querySelector("textarea");
    if (row === undefined || note === null) continue;
    const had = answers[row.id];
    note.value = had?.note ?? "";
    if (typeof had?.answer === "string") card.dataset["answer"] = had.answer;
    for (const radio of Array.from(card.querySelectorAll<HTMLInputElement>("input[type=radio]"))) {
      radio.checked = had?.answer === radio.value;
      radio.addEventListener("change", () => {
        answers[row.id] = { answer: radio.value, note: note.value };
        card.dataset["answer"] = radio.value;
        save();
        count();
      });
    }
    note.addEventListener("input", () => {
      answers[row.id] = { answer: answers[row.id]?.answer ?? null, note: note.value };
      save();
    });
  }
  document.getElementById("download")?.addEventListener("click", () => {
    const out = rows.map((r) => ({ scene: r.scene, cut: r.cut, rule: r.rule, answer: answers[r.id]?.answer ?? null, note: answers[r.id]?.note ?? "", message: r.message }));
    const url = URL.createObjectURL(new Blob([`${JSON.stringify(out, null, 2)}\n`], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "review-answers.json";
    link.click();
    URL.revokeObjectURL(url);
  });
  count();
}

function shot(name: string, cut: number): string {
  const src = `${encodeURIComponent(name)}/${shotFile(cut, "light")}`;
  return `<a class="shot" href="${src}" target="_blank"><img src="${src}" alt="컷 ${cut} 화면" loading="lazy"></a>`;
}

const choices = [["right", "맞음"], ["wrong", "틀림"], ["trivial", "사소함"]] as const;

function card(f: Saved, i: number): string {
  const pointed = f.cut === null && f.shot !== null ? ` · 컷 ${f.shot}을 가리킨다` : "";
  return `<article class="card" data-i="${i}">
<p class="rule">${esc(f.rule)}${pointed}</p>
<p>${esc(f.message)}</p>
<p class="evidence">모델이 본 것: ${esc(f.evidence)}</p>
<fieldset class="answer"><legend class="muted">이 지적은</legend>
${choices.map(([value, label]) => `<label><input type="radio" name="a${i}" value="${value}"> ${label}</label>`).join("\n")}
</fieldset>
<textarea rows="2" aria-label="메모" placeholder="메모"></textarea>
</article>`;
}

// A cut block also offers the cut before it, since the change checks compare the two.
function block(name: string, at: number | null, cards: string, before: boolean): string {
  const earlier = before && at !== null && at > 1 ? `<details><summary>앞 컷(컷 ${at - 1}) 보기</summary>${shot(name, at - 1)}</details>` : "";
  const figure = at === null ? "" : `<div class="figure">${shot(name, at)}${earlier}</div>`;
  return `<div class="block${at === null ? "" : " has-shot"}">${figure}<div class="cards">${cards}</div></div>`;
}

function readReviewed(out: string): Reviewed[] {
  return readScenes(out).flatMap(({ name, scene, cuts, dir }) => {
    const file = join(dir, runFile(1));
    if (!existsSync(file)) return [];
    return [{ name, scene, cuts, findings: savedShape(JSON.parse(readFileSync(file, "utf8")), file).findings }];
  });
}

export function review(out: string): { html: string; scenes: number; findings: number } {
  const scenes = readReviewed(out);
  if (scenes.length === 0) throw new Error(`${out} 아래에 ${runFile(1)}이 있는 장면 폴더가 없다. 먼저 --llm으로 채점한다`);
  const entries: Entry[] = [];
  const add = (name: string, f: Saved): string => {
    entries.push({ id: [name, f.cut ?? "scene", f.rule, f.message].join("|"), scene: name, cut: f.cut, rule: f.rule, message: f.message });
    return card(f, entries.length - 1);
  };
  const sections = scenes.map(({ name, scene, cuts, findings }) => {
    const all = Array.from({ length: cuts }, (_, i) => i + 1);
    const whole = findings.filter((f) => f.cut === null).map((f) => block(name, f.shot, add(name, f), false));
    const perCut = all.flatMap((cut) => {
      const here = findings.filter((f) => f.cut === cut);
      return here.length === 0 ? [] : [`<h3>컷 ${cut}</h3>${block(name, cut, here.map((f) => add(name, f)).join("\n"), true)}`];
    });
    const thumbs = all.map((cut) => `<figure>${shot(name, cut)}<figcaption>컷 ${cut}</figcaption></figure>`).join("");
    return `<section>
<h2>${esc(name)}</h2>
<p class="muted">${esc(scene)} · 지적 ${findings.length}개</p>
<details class="strip"><summary>컷 ${cuts}장 모두 보기</summary><div class="thumbs">${thumbs}</div></details>
${whole.length === 0 ? "" : `<h3>장면 전체</h3>${whole.join("\n")}`}
${perCut.join("\n")}
${findings.length === 0 ? `<p class="muted">지적이 없다.</p>` : ""}
</section>`;
  });
  const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LLM 지적 검토</title>
<style>${css}</style>
</head>
<body>
<main>
<div class="top"><h1>LLM 지적 검토</h1><span id="progress" class="muted"></span><button id="download" type="button">답 내려받기</button><p id="status"></p></div>
<ul class="legend">
<li>지적마다 컷 화면을 보고 하나를 고른다. 맞음은 화면에 그 문제가 있고 고칠 만하다. 틀림은 화면에 그런 문제가 없다. 사소함은 문제는 있지만 고쳐도 배우는 데 차이가 거의 없다.</li>
<li>답은 이 브라우저에 저장된다. 다 고르면 답 내려받기를 누른다.</li>
</ul>
${sections.join("\n")}
</main>
<script type="application/json" id="data">${inScript(entries)}</script>
<script>(${wire.toString()})(${inScript(`ltt-review:${resolve(out)}`)});</script>
</body>
</html>
`;
  return { html, scenes: scenes.length, findings: entries.length };
}
