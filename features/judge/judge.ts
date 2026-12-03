import { mkdirSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { launch } from "./cdp.ts";
import { observe, slots, type Observation, type Theme, type View } from "./observe.ts";
import { findings, type Finding } from "./rules.ts";

export type Shot = { cut: number; theme: Theme; path: string };
// A touch cut has a control the learner can change. Guess cuts count as guess even though their choices are buttons.
export type Kind = "plain" | "guess" | "touch";
// What the light theme shows on one cut: the visible text of the sentence and of the stage.
export type Screen = { cut: number; kind: Kind; say: string; stage: string };
export type Report = { scene: string; cuts: number; title: string; screens: Screen[]; findings: Finding[]; shots: Shot[] };
export type Options = { out?: string; tabs?: number };

export const outDir = (out: string, scene: string): string => join(out, basename(scene, extname(scene)));
export const shotFile = (cut: number, theme: Theme): string => `cut-${cut}-${theme}.png`;
export const pictureFile = (cut: number): string => `cut-${cut}-picture.png`;

function screens(o: Observation): Screen[] {
  return o.views.filter((v) => v.theme === "light").sort((a, b) => a.cut - b.cut).map((v) => ({
    cut: v.cut,
    kind: o.facts.guess[v.cut - 1] === true ? "guess" : v.probe.controls > 0 ? "touch" : "plain",
    say: v.probe.say,
    stage: v.probe.stage,
  }));
}

function save(dir: string, views: View[], report: Report): Report {
  mkdirSync(dir, { recursive: true });
  const shots = views.map(({ cut, theme, png, picture }) => {
    const path = resolve(dir, shotFile(cut, theme));
    writeFileSync(path, png);
    if (picture !== null) writeFileSync(join(dir, pictureFile(cut)), picture);
    return { cut, theme, path };
  });
  const saved = { ...report, shots };
  writeFileSync(join(dir, "report.json"), `${JSON.stringify(saved, null, 2)}\n`);
  return saved;
}

export async function judge(scenes: string[], options: Options = {}): Promise<Report[]> {
  const browser = await launch();
  const slot = slots(options.tabs ?? 8);
  try {
    return await Promise.all(scenes.map(async (scene): Promise<Report> => {
      const o = await observe(browser, slot, scene);
      const report: Report = "broken" in o
        ? { scene, cuts: 0, title: "", screens: [], findings: [{ rule: "cut-open", cut: null, theme: null, message: o.broken }], shots: [] }
        : { scene, cuts: o.facts.guess.length, title: o.facts.title, screens: screens(o), findings: findings(o), shots: [] };
      return options.out === undefined ? report : save(outDir(options.out, scene), "views" in o ? o.views : [], report);
    }));
  } finally {
    await browser.close();
  }
}
