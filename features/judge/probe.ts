import { array, boolean, nullable, number, object, string } from "./parse.ts";

// The functions below run inside the scene page: main code sends their source over Runtime.evaluate.
// They must not reference anything outside their own body.

declare const SCENE: { title: unknown; cue: { word: unknown; story: unknown }; cuts: { guess?: unknown }[] };

export const sceneFacts = object({ title: string, word: string, story: string, guess: array(boolean) });
export type Facts = ReturnType<typeof sceneFacts>;

export function readScene(): unknown {
  return { title: SCENE.title, word: SCENE.cue.word, story: SCENE.cue.story, guess: SCENE.cuts.map((cut) => cut.guess === true) };
}

export function settle(): Promise<void> {
  return document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

export const probed = object({
  shown: string,
  total: string,
  say: string,
  stage: string,
  stageEmpty: boolean,
  scrollWidth: number,
  clientWidth: number,
  height: number,
  viewBoxes: array(nullable(string)),
  texts: array(object({ text: string, size: number })),
  rules: array(object({ selector: string, media: array(string), css: string })),
  marks: array(object({ tag: string, attr: string, value: string })),
  count: string,
  cueVisible: boolean,
  prevDisabled: boolean,
  nextVisible: boolean,
  buttons: array(string),
  controls: number,
  animated: boolean,
  stageTop: number,
  stageHeight: number,
});
export type Probe = ReturnType<typeof probed>;

export function probe(): Probe {
  const root = document.documentElement;
  const byId = (id: string): HTMLElement | null => document.getElementById(id);
  const seen = (el: Element): boolean => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const textOf = (node: Node): string => (node.textContent ?? "").trim();
  const visibleText = (el: HTMLElement | null): string => {
    if (el === null) return "";
    const parts: string[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (textOf(node) !== "" && node.parentElement !== null && seen(node.parentElement)) parts.push(textOf(node));
    }
    return parts.join(" ");
  };

  const rules: Probe["rules"] = [];
  const collect = (list: CSSRuleList, media: string[], outer: string): void => {
    for (const rule of Array.from(list)) {
      if (rule instanceof CSSStyleRule) {
        const selector = outer === "" ? rule.selectorText : `${outer} ${rule.selectorText}`;
        rules.push({ selector, media, css: rule.style.cssText });
        collect(rule.cssRules, media, selector);
      } else if (rule instanceof CSSMediaRule) {
        collect(rule.cssRules, [...media, rule.conditionText], outer);
      } else if (rule instanceof CSSKeyframesRule) {
        for (const frame of Array.from(rule.cssRules)) {
          if (frame instanceof CSSKeyframeRule) rules.push({ selector: `@keyframes ${rule.name} ${frame.keyText}`, media, css: frame.style.cssText });
        }
      } else if (rule instanceof CSSGroupingRule) {
        collect(rule.cssRules, media, outer);
      }
    }
  };
  // Linked sheets are the external rule's concern, and reading a cross-origin sheet's rules throws.
  for (const sheet of Array.from(document.styleSheets)) if (sheet.href === null) collect(sheet.cssRules, [], "");

  const colorAttributes = ["fill", "stroke", "stop-color", "flood-color", "lighting-color", "color", "bgcolor", "style"];
  const marks: Probe["marks"] = [];
  for (const el of Array.from(document.body.querySelectorAll("*"))) {
    for (const attr of colorAttributes) {
      const value = el.getAttribute(attr);
      if (value !== null) marks.push({ tag: el.localName, attr, value });
    }
  }

  const stage = byId("stage");
  const inStage = (selector: string): Element[] => Array.from(stage === null ? [] : stage.querySelectorAll(selector));
  const ownText = (el: Element): boolean => Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && textOf(n) !== "");
  const cue = byId("cue"), prev = byId("prev"), next = byId("next");
  const box = stage === null ? null : stage.getBoundingClientRect();

  return {
    shown: root.dataset["cut"] ?? "",
    total: root.dataset["cuts"] ?? "",
    say: visibleText(byId("say")),
    stage: visibleText(stage),
    stageEmpty: stage === null || (stage.childElementCount === 0 && textOf(stage) === ""),
    scrollWidth: root.scrollWidth,
    clientWidth: root.clientWidth,
    height: Math.ceil(root.scrollHeight),
    viewBoxes: inStage("svg").filter((svg) => svg.parentElement?.closest("svg") === null).map((svg) => svg.getAttribute("viewBox")),
    texts: inStage("text, tspan").filter((el) => seen(el) && ownText(el)).map((el) => ({ text: textOf(el), size: parseFloat(getComputedStyle(el).fontSize) })),
    rules,
    marks,
    count: byId("count")?.textContent ?? "",
    cueVisible: cue !== null && seen(cue),
    prevDisabled: prev instanceof HTMLButtonElement && prev.disabled,
    nextVisible: next !== null && seen(next),
    buttons: inStage("button").filter(seen).map(textOf),
    controls: inStage("button, input, select, textarea").filter(seen).length,
    // Screenshots can miss a declarative animation: Linux headless Chrome sometimes leaves a SMIL change unpainted.
    animated: document.querySelector("animate, animateMotion, animateTransform, set") !== null
      || document.getAnimations().some((a) => a.playState === "running"),
    stageTop: box === null ? 0 : Math.floor(box.top + window.scrollY),
    stageHeight: box === null ? 0 : Math.ceil(box.height),
  };
}

export async function choose(cut: number, index: number): Promise<string> {
  const settled = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 30))));
  if (location.hash !== `#cut-${cut}`) {
    location.hash = `cut-${cut}`;
    await settled();
  }
  const stage = document.getElementById("stage");
  const buttons = Array.from(stage === null ? [] : stage.querySelectorAll("button"))
    .filter((b) => b.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  buttons[index]?.click();
  await settled();
  return document.documentElement.dataset["cut"] ?? "";
}
