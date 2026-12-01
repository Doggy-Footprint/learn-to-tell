import { posix } from "node:path";
import ts from "typescript";
import { hasTrailer, lineOf, ownerOf, resolveFrom, walk, type Code, type Hit, type Owner, type Repo } from "./source.ts";

type Crossing = { from: Owner; to: Owner; target: string; path: string; line: number };

function moduleSpecifier(node: ts.Node): ts.Node | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) return node.argument.literal;
  if (!ts.isCallExpression(node)) return undefined;
  const loads = node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require");
  return loads ? node.arguments[0] : undefined;
}

function crossings(code: Code): Crossing[] {
  const from = ownerOf(code.path);
  const found: Crossing[] = [];
  walk(code.sf, (node) => {
    const spec = moduleSpecifier(node);
    if (spec === undefined || !ts.isStringLiteralLike(spec) || !/^\.\.?\//.test(spec.text)) return;
    const target = resolveFrom(code.path, spec.text);
    if (target === undefined || ownerOf(target) === from) return;
    found.push({ from, to: ownerOf(target), target, path: code.path, line: lineOf(code.sf, spec.getStart(code.sf)) });
  });
  return found;
}

export function unitImport(repo: Repo): Hit[] {
  return repo.code.flatMap(crossings).flatMap(({ to, target, path, line }) => {
    if (to === "root") return [{ path, line, message: `단위가 루트 파일을 import한다: ${target}. 필요한 코드를 이 단위 안으로 옮긴다` }];
    if (target === `${to}/index.ts`) return [];
    return [{ path, line, message: `${to}의 내부 파일을 import한다: ${target}. ${to}/index.ts에서 내보내고 그것을 import한다` }];
  });
}

export function unitCycle(repo: Repo): Hit[] {
  const graph = new Map<Owner, Map<Owner, Crossing>>();
  for (const c of repo.code.flatMap(crossings)) {
    const edges = graph.get(c.from) ?? new Map<Owner, Crossing>();
    if (!edges.has(c.to)) edges.set(c.to, c);
    graph.set(c.from, edges);
  }
  const state = new Map<Owner, "open" | "done">();
  const stack: Owner[] = [];
  const hits: Hit[] = [];
  const visit = (unit: Owner): void => {
    state.set(unit, "open");
    stack.push(unit);
    for (const [next, edge] of [...(graph.get(unit) ?? [])].sort(([a], [b]) => a.localeCompare(b))) {
      if (state.get(next) === "open") {
        const cycle = [...stack.slice(stack.indexOf(next)), next].join(" -> ");
        hits.push({ path: edge.path, line: edge.line, message: `단위 import가 순환한다: ${cycle}. 한쪽 의존을 끊거나 둘이 함께 쓰는 부분을 새 단위로 뺀다` });
      } else if (!state.has(next)) visit(next);
    }
    stack.pop();
    state.set(unit, "done");
  };
  for (const unit of [...graph.keys()].sort()) if (!state.has(unit)) visit(unit);
  return hits;
}

function isPathValue(node: ts.StringLiteralLike): boolean {
  const parent = node.parent;
  if (moduleSpecifier(parent) === node || ts.isLiteralTypeNode(parent)) return false;
  return !((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent)) && parent.name === node);
}

export function unitPath(repo: Repo): Hit[] {
  const hits: Hit[] = [];
  for (const code of repo.code) {
    const self = ownerOf(code.path);
    walk(code.sf, (node) => {
      if (!ts.isStringLiteralLike(node) || !/^\S*\/\S*$/.test(node.text) || !isPathValue(node)) return;
      const target = /^\.\.?\//.test(node.text) ? resolveFrom(code.path, node.text) : posix.normalize(node.text);
      const owner = target === undefined ? "root" : ownerOf(target.replace(/\/$/, ""));
      if (owner === "root" || owner === self) return;
      hits.push({
        path: code.path,
        line: lineOf(code.sf, node.getStart(code.sf)),
        message: `다른 단위 ${owner}의 내부 경로를 적었다: ${node.text}. ${owner}/index.ts가 그 경로나 내용을 내보내게 하고 import한다`,
      });
    });
  }
  return hits;
}

// The checks a loop is judged by, and the version field whose change publishes a release.
const guardrails = [".claude-plugin/", ".github/", ".gitignore", "AGENTS.md", "CLAUDE.md", "SELF-ITERATION-LOOP.md", "package-lock.json", "package.json", "tools/lint/", "tsconfig.json"];
const escapeTrailers = ["Cross-unit", "Test-removed"];

export function loopGuard(repo: Repo): Hit[] {
  const change = repo.change;
  if (change === undefined || !change.loop) return [];
  const guarded = (path: string): boolean => guardrails.some((g) => (g.endsWith("/") ? path.startsWith(g) : path === g));
  const touched = [...change.paths, ...change.deleted].filter(guarded).sort();
  return [
    ...touched.map((path) => ({ path, line: 0, message: "루프 브랜치가 guardrail 파일을 고쳤다. 변경을 되돌리고 .wt/<iteration-name>/patches/에 패치로 남긴다" })),
    ...escapeTrailers.filter((key) => change.trailers.has(key)).map((key) => ({
      path: ".",
      line: 0,
      message: `루프 브랜치는 ${key}: trailer로 규칙을 피하지 않는다. 단위마다 브랜치를 나누고, 테스트를 줄여야 하면 패치로 남긴다`,
    })),
  ];
}

export function unitScope(repo: Repo): Hit[] {
  const change = repo.change;
  if (change === undefined || hasTrailer(change, "Cross-unit")) return [];
  const counts = new Map<Owner, number>();
  for (const path of [...change.paths, ...change.deleted]) counts.set(ownerOf(path), (counts.get(ownerOf(path)) ?? 0) + 1);
  if (counts.size < 2) return [];
  const owners = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([owner, n]) => `${owner} ${n}개`).join(", ");
  return [{
    path: ".",
    line: 0,
    message: `변경이 ${counts.size}곳에 걸친다: ${owners}. 단위마다 따로 바꾸거나, 함께 바뀌어야 하면 커밋에 "Cross-unit: <이유>" trailer를 단다`,
  }];
}
