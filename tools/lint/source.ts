import { posix } from "node:path";
import ts from "typescript";

export type RepoFile = { path: string; text: string };
export type UnitId = string;
export type Owner = UnitId | "root";
export type Change = { paths: string[]; deleted: string[]; before: RepoFile[]; trailers: Map<string, string[]>; loop: boolean };
export type Hit = { path: string; line: number; message: string };
export type Comment = { line: number; text: string };
export type Code = RepoFile & { sf: ts.SourceFile; comments: Comment[] };
export type Repo = { files: RepoFile[]; paths: Set<string>; code: Code[]; change: Change | undefined };

const unitParents = ["features", "skills", "tools"];

// An external tool fixes where these files live, so the unit that uses them owns them.
const fixedOwners: Record<string, UnitId> = {
  ".claude-plugin/plugin.json": "features/release",
  ".github/workflows/release.yml": "features/release",
  "vercel.json": "features/site",
};

export function ownerOf(path: string): Owner {
  const fixed = fixedOwners[path];
  if (fixed !== undefined) return fixed;
  const [parent = "", name = "", ...rest] = path.split("/");
  return unitParents.includes(parent) && rest.length > 0 ? `${parent}/${name}` : "root";
}

export const isCode = (path: string): boolean => /\.(ts|mts|cts|js|mjs|cjs)$/.test(path);
export const isTyped = (path: string): boolean => /\.[mc]?ts$/.test(path);
export const isTest = (path: string): boolean => /\.test\.[^/]+$/.test(path);

export function resolveFrom(from: string, spec: string): string | undefined {
  const path = posix.normalize(posix.join(posix.dirname(from), spec));
  return path === ".." || path.startsWith("../") ? undefined : path;
}

export function hasTrailer(change: Change, key: string): boolean {
  return (change.trailers.get(key) ?? []).some((value) => value.trim() !== "");
}

export function lineOf(sf: ts.SourceFile, pos: number): number {
  return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

export function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

export function has(node: ts.Node, test: (node: ts.Node) => boolean): boolean {
  const found = ts.forEachChild(node, (child) => test(child) || (!ts.isFunctionLike(child) && has(child, test)) || undefined);
  return found === true;
}

export function calleeName(callee: ts.Expression): string {
  if (ts.isIdentifier(callee)) return callee.text;
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
}

export function parse(path: string, text: string): ts.SourceFile {
  return ts.createSourceFile(`/${path}`, text, ts.ScriptTarget.Latest, true, isTyped(path) ? ts.ScriptKind.TS : ts.ScriptKind.JS);
}

// Every comment sits in the trivia after some node or list boundary; same-line comments are trailing ranges.
function commentsOf(sf: ts.SourceFile): Comment[] {
  const found = new Map<number, Comment>();
  const take = (pos: number): void => {
    const ranges = [...(ts.getLeadingCommentRanges(sf.text, pos) ?? []), ...(ts.getTrailingCommentRanges(sf.text, pos) ?? [])];
    for (const r of ranges) found.set(r.pos, { line: lineOf(sf, r.pos), text: sf.text.slice(r.pos, r.end) });
  };
  const visit = (node: ts.Node): void => {
    take(node.pos);
    take(node.end);
    ts.forEachChild(node, visit, (nodes) => {
      take(nodes.pos);
      take(nodes.end);
      nodes.forEach(visit);
    });
  };
  visit(sf);
  return [...found.values()];
}

export function readRepo(files: RepoFile[], change: Change | undefined): Repo {
  const code = files.filter((f) => isCode(f.path)).map((f) => {
    const sf = parse(f.path, f.text);
    return { ...f, sf, comments: commentsOf(sf) };
  });
  return { files, paths: new Set(files.map((f) => f.path)), code, change };
}
