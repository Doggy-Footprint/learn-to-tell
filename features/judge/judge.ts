import { mkdirSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { launch } from "./cdp.ts";
import { observe, slots, type Theme, type View } from "./observe.ts";
import { findings, type Finding } from "./rules.ts";

export type Shot = { cut: number; theme: Theme; path: string };
export type Report = { scene: string; cuts: number; findings: Finding[]; shots: Shot[] };
export type Options = { out?: string; tabs?: number };

export const outDir = (out: string, scene: string): string => join(out, basename(scene, extname(scene)));
export const shotFile = (cut: number, theme: Theme): string => `cut-${cut}-${theme}.png`;

function save(dir: string, views: View[], report: Report): Report {
  mkdirSync(dir, { recursive: true });
  const shots = views.map(({ cut, theme, png }) => {
    const path = resolve(dir, shotFile(cut, theme));
    writeFileSync(path, png);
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
        ? { scene, cuts: 0, findings: [{ rule: "cut-open", cut: null, theme: null, message: o.broken }], shots: [] }
        : { scene, cuts: o.facts.guess.length, findings: findings(o), shots: [] };
      return options.out === undefined ? report : save(outDir(options.out, scene), "views" in o ? o.views : [], report);
    }));
  } finally {
    await browser.close();
  }
}
