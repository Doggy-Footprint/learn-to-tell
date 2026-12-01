import { existsSync } from "node:fs";
import { judge, outDir, type Options } from "./judge.ts";
import { rules } from "./rules.ts";

const usage = "usage: node features/judge/main.ts <scene.html>... [--out <dir>] | --rules";

function rulesTable(): string {
  const rows = Object.entries(rules).map(([id, rule]) => `| ${id} | ${rule.blocks.replaceAll("|", "\\|")} |`);
  return ["| id | 잡는 것 |", "| --- | --- |", ...rows].join("\n");
}

function parseArgs(args: string[]): { scenes: string[]; options: Options } | string {
  const scenes: string[] = [];
  const options: Options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--out") {
      const dir = args[++i];
      if (dir === undefined || dir.startsWith("--")) return "--out 뒤에 폴더를 적는다";
      options.out = dir;
    } else if (arg.startsWith("--")) {
      return `모르는 옵션: ${arg}`;
    } else if (!existsSync(arg)) {
      return `장면 파일이 없다: ${arg}`;
    } else {
      scenes.push(arg);
    }
  }
  if (scenes.length === 0) return "장면 파일을 하나 이상 적는다";
  const out = options.out;
  if (out !== undefined && new Set(scenes.map((s) => outDir(out, s))).size < scenes.length) return "--out 아래 폴더 이름이 겹친다. 파일 이름이 다른 장면만 함께 넘긴다";
  return { scenes, options };
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--rules") {
  console.log(rulesTable());
} else {
  const parsed = parseArgs(args);
  if (typeof parsed === "string") {
    console.error(`${parsed}\n${usage}`);
    process.exitCode = 2;
  } else {
    try {
      const reports = await judge(parsed.scenes, parsed.options);
      for (const r of reports) {
        for (const f of r.findings) console.log(`${r.scene} ${f.cut ?? "-"} ${f.theme ?? "-"} ${f.rule} ${f.message}`);
      }
      process.exitCode = reports.some((r) => r.findings.length > 0) ? 1 : 0;
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 3;
    }
  }
}
