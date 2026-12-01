import { dirname, posix } from "node:path";
import ts from "typescript";
import { calleeName, has, hasTrailer, isTest, isTyped, lineOf, parse, walk, type Code, type Hit, type Repo } from "./source.ts";

function commentHits(repo: Repo, pattern: RegExp, message: (match: string) => string): Hit[] {
  return repo.code.flatMap((code) => code.comments.flatMap((c) => {
    const m = pattern.exec(c.text);
    if (m === null) return [];
    return [{ path: code.path, line: c.line + c.text.slice(0, m.index).split("\n").length - 1, message: message(m[0]) }];
  }));
}

function nodeHits(codes: Code[], message: (node: ts.Node, code: Code) => string | undefined): Hit[] {
  const hits: Hit[] = [];
  for (const code of codes) {
    walk(code.sf, (node) => {
      const text = message(node, code);
      if (text !== undefined) hits.push({ path: code.path, line: lineOf(code.sf, node.getStart(code.sf)), message: text });
    });
  }
  return hits;
}

const suppression = /@ts-ignore|@ts-expect-error|@ts-nocheck|eslint-disable|biome-ignore|oxlint-disable|prettier-ignore|\bnoqa\b|\btype:\s*ignore\b|istanbul ignore|c8 ignore/;
const suppressionMessage = (mark: string): string => `검사를 끄는 표시: ${mark}. 표시를 지우고 검사가 가리키는 원인을 고친다`;

export function noSuppression(repo: Repo): Hit[] {
  const html = repo.files.filter((f) => f.path.endsWith(".html")).flatMap((f) => f.text.split("\n").flatMap((text, i) => {
    const m = suppression.exec(text);
    return m === null ? [] : [{ path: f.path, line: i + 1, message: suppressionMessage(m[0]) }];
  }));
  return [...commentHits(repo, suppression, suppressionMessage), ...html];
}

function propertyName(p: ts.ObjectLiteralElementLike): string {
  return p.name !== undefined && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : "";
}

export function noSkip(repo: Repo): Hit[] {
  return nodeHits(repo.code.filter((c) => isTest(c.path)), (node) => {
    if (!ts.isCallExpression(node)) return undefined;
    const name = calleeName(node.expression);
    const marked = ts.isPropertyAccessExpression(node.expression) && /^(skip|only|todo)$/.test(name);
    const optioned = /^(test|it|describe|suite)$/.test(name) &&
      node.arguments.some((a) => ts.isObjectLiteralExpression(a) && a.properties.some((p) => /^(skip|only|todo)$/.test(propertyName(p))));
    if (!marked && !optioned && !/^x(it|describe|test)$/.test(name)) return undefined;
    return "테스트를 건너뛰거나 일부만 돌린다. 실패하는 원인을 고치고 skip, only, todo 표시를 지운다";
  });
}

function countTests(sf: ts.SourceFile): number {
  let n = 0;
  walk(sf, (node) => {
    if (ts.isCallExpression(node) && /^(test|it)$/.test(calleeName(node.expression))) n++;
  });
  return n;
}

export function testRemoved(repo: Repo): Hit[] {
  const change = repo.change;
  if (change === undefined || hasTrailer(change, "Test-removed")) return [];
  const fix = `테스트를 되살리거나, 지워야 하면 커밋에 "Test-removed: <이유>" trailer를 단다`;
  const deleted = change.deleted.filter(isTest).map((path) => ({ path, line: 0, message: `테스트 파일을 지웠다. ${fix}` }));
  const fewer = change.before.filter((b) => isTest(b.path)).flatMap((b) => {
    const now = repo.code.find((c) => c.path === b.path);
    if (now === undefined) return [];
    const was = countTests(parse(b.path, b.text)), is = countTests(now.sf);
    return is < was ? [{ path: b.path, line: 1, message: `테스트가 ${was}개에서 ${is}개로 줄었다. ${fix}` }] : [];
  });
  return [...deleted, ...fewer];
}

function isMethodCall(node: ts.Node, object: string, method: string): boolean {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) && node.expression.expression.text === object && node.expression.name.text === method;
}

export function noAny(repo: Repo): Hit[] {
  return nodeHits(repo.code, (node, code) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword && isTyped(code.path)) return "any 타입. 실제 타입을 적거나 unknown으로 받고 좁힌다";
    if (ts.isAsExpression(node) && ts.isAsExpression(node.expression) && node.expression.type.kind === ts.SyntaxKind.UnknownKeyword) {
      return "as unknown as 이중 단언. 값을 검사해 타입을 좁히거나 선언된 타입을 고친다";
    }
    const arg = ts.isCallExpression(node) ? node.arguments[0] : undefined;
    if (arg !== undefined && isMethodCall(node, "JSON", "parse") && isMethodCall(arg, "JSON", "stringify")) return "JSON.parse(JSON.stringify(x)) 복사. structuredClone(x)를 쓴다";
    return undefined;
  });
}

function isDefault(e: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (ts.isArrayLiteralExpression(e)) return e.elements.length === 0;
  if (ts.isObjectLiteralExpression(e)) return e.properties.length === 0;
  if (ts.isStringLiteralLike(e)) return e.text === "";
  if (ts.isNumericLiteral(e)) return e.text === "0";
  if (ts.isIdentifier(e)) return e.text === "undefined";
  return e.kind === ts.SyntaxKind.NullKeyword || e.kind === ts.SyntaxKind.FalseKeyword;
}

const swallowMessage = "오류를 삼킨다. 다시 던지거나, 다룰 수 있는 오류만 골라 처리하고 나머지는 던진다";

export function noSwallow(repo: Repo): Hit[] {
  return nodeHits(repo.code, (node) => {
    if (ts.isCatchClause(node)) {
      const body = node.block;
      const returnsDefault = has(body, (n) => ts.isReturnStatement(n) && (n.expression === undefined || isDefault(n.expression)));
      return body.statements.length === 0 || (returnsDefault && !has(body, ts.isThrowStatement)) ? swallowMessage : undefined;
    }
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== "catch") return undefined;
    const handler = node.arguments[0];
    if (handler === undefined || !(ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))) return undefined;
    const empty = ts.isBlock(handler.body) ? handler.body.statements.length === 0 : isDefault(handler.body);
    return empty ? swallowMessage : undefined;
  });
}

const checkerOptions: ts.CompilerOptions = {
  strict: true,
  noUncheckedIndexedAccess: true,
  exactOptionalPropertyTypes: true,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
  noEmit: true,
  lib: ["lib.esnext.d.ts"],
  types: [],
};
const libDir = dirname(ts.getDefaultLibFilePath(checkerOptions));
const libFiles = new Map<string, ts.SourceFile>();

// Repo files come from memory; only TypeScript's own lib .d.ts files are read from its install.
function libFile(name: string): ts.SourceFile | undefined {
  if (!name.startsWith(libDir)) return undefined;
  const cached = libFiles.get(name);
  if (cached !== undefined) return cached;
  const text = ts.sys.readFile(name);
  if (text === undefined) return undefined;
  const sf = ts.createSourceFile(name, text, ts.ScriptTarget.Latest);
  libFiles.set(name, sf);
  return sf;
}

function checkerFor(codes: Code[]): ts.TypeChecker {
  const own = new Map(codes.map((c) => [c.sf.fileName, c.sf]));
  const host: ts.CompilerHost = {
    getSourceFile: (name) => own.get(name) ?? libFile(name),
    fileExists: (name) => own.has(name) || libFile(name) !== undefined,
    readFile: (name) => (own.get(name) ?? libFile(name))?.text,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    writeFile: () => undefined,
  };
  return ts.createProgram({ rootNames: [...own.keys()], options: checkerOptions, host }).getTypeChecker();
}

const nullish = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void;

function nullable(checker: ts.TypeChecker, type: ts.Type): boolean {
  if (type.isUnion()) return type.types.some((t) => nullable(checker, t));
  if ((type.flags & ts.TypeFlags.Instantiable) !== 0) {
    const base = checker.getBaseConstraintOfType(type);
    return base === undefined || base === type || nullable(checker, base);
  }
  return (type.flags & nullish) !== 0;
}

export function noUnneededOptional(repo: Repo): Hit[] {
  const codes = repo.code.filter((c) => isTyped(c.path));
  const sites: { code: Code; operand: ts.Expression; operator: ts.Node }[] = [];
  for (const code of codes) {
    walk(code.sf, (node) => {
      if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isCallExpression(node)) && node.questionDotToken !== undefined) {
        sites.push({ code, operand: node.expression, operator: node.questionDotToken });
      } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
        sites.push({ code, operand: node.left, operator: node.operatorToken });
      }
    });
  }
  if (sites.length === 0) return [];
  const checker = checkerFor(codes);
  return sites.filter((s) => !nullable(checker, checker.getTypeAtLocation(s.operand))).map(({ code, operator }) => {
    const op = operator.getText(code.sf);
    const fix = op === "??" ? "??와 오른쪽 값을 지운다" : "?.를 .로 바꾼다";
    return { path: code.path, line: lineOf(code.sf, operator.getStart(code.sf)), message: `${op}의 왼쪽은 null이나 undefined가 될 수 없다. ${fix}` };
  });
}

export function noStub(repo: Repo): Hit[] {
  const marks = commentHits(repo, /\b(TODO|FIXME|XXX|HACK)\b|(\.\.\.|…)\s*rest\b/, (m) => `할 일 표시: ${m}. 지금 구현하거나 표시와 함께 지운다`);
  const thrown = nodeHits(repo.code, (node, code) =>
    ts.isThrowStatement(node) && /not implemented/i.test(node.expression.getText(code.sf)) ? "구현하지 않은 자리를 throw로 남겼다. 지금 구현하거나 그 경로를 지운다" : undefined);
  return [...marks, ...thrown];
}

const narrative = [
  /\bstep \d+/i,
  /^[\s*/]*(?:(?:Updated|Changed|Fixed|Added|Removed|Now)\b(?!-)|New:)/m,
  /\bbackwards? compat|\blegacy\b|\bdeprecated\b|\bkept for\b/i,
];
const slop = /\b(?:additionally|crucial(?:ly)?|delv(?:e|es|ed|ing)|enhanc(?:e|es|ed|ing|ement)|foster(?:s|ed|ing)?|landscape|pivotal|showcas(?:e|es|ed|ing)|testament|underscor(?:e|es|ed|ing)|vibrant|seamless(?:ly)?|robust(?:ly|ness)?|comprehensive(?:ly)?|leverag(?:e|es|ed|ing)|utiliz(?:e|es|ed|ing|ation))\b/i;

export function noNarrativeComment(repo: Repo): Hit[] {
  const history = narrative.flatMap((pattern) =>
    commentHits(repo, pattern, (m) => `변경 이력이나 단계를 말하는 주석: ${m.replace(/^[\s*/]+/, "")}. 이력은 커밋 메시지에 두고, 주석에는 코드만으로 알 수 없는 이유만 적는다`));
  const words = commentHits(repo, slop, (m) => `꾸밈말 주석: ${m}. 구체적인 사실로 고쳐 쓰거나 지운다`);
  return [...history, ...words];
}

export function fileSize(repo: Repo): Hit[] {
  return repo.code.flatMap((code) => {
    const lines = code.text.split("\n").length - (code.text.endsWith("\n") ? 1 : 0);
    return lines > 500 ? [{ path: code.path, line: 501, message: `${lines}줄이다. 책임별로 파일을 나눠 500줄 이하로 만든다` }] : [];
  });
}

function linkTarget(from: string, raw: string): string | undefined {
  if (/^([a-z][a-z\d+.-]*:|[#/<])/i.test(raw)) return undefined;
  const target = raw.replace(/[#?].*$/, "");
  return target === "" ? undefined : posix.normalize(posix.join(posix.dirname(from), target));
}

function codePath(raw: string): string | undefined {
  if (!raw.includes("/") || /\s|[<*]/.test(raw) || /^(~|\/|http)/.test(raw)) return undefined;
  return posix.normalize(raw);
}

export function deadPath(repo: Repo): Hit[] {
  const exists = (path: string): boolean => path.endsWith("/") ? repo.files.some((f) => f.path.startsWith(path)) : repo.paths.has(path);
  const hits: Hit[] = [];
  for (const doc of repo.files.filter((f) => f.path.endsWith(".md"))) {
    let fenced = false;
    doc.text.split("\n").forEach((line, i) => {
      const fence = /^\s*(```|~~~)/.test(line);
      if (fence) fenced = !fenced;
      if (fence || fenced) return;
      const captures = (pattern: RegExp): string[] => [...line.matchAll(pattern)].map((m) => m[1] ?? "");
      const refs = [
        ...captures(/\]\(([^)\s]+)/g).map((raw) => ({ raw, path: linkTarget(doc.path, raw) })),
        ...captures(/`([^`]+)`/g).map((raw) => ({ raw, path: codePath(raw) })),
      ];
      for (const { raw, path } of refs) {
        if (path !== undefined && !exists(path)) hits.push({ path: doc.path, line: i + 1, message: `없는 경로: ${raw}. 경로를 고치거나 지운다. 폴더는 끝에 /를 붙인다` });
      }
    });
  }
  return hits;
}

export function tsOnly(repo: Repo): Hit[] {
  return repo.files.filter((f) => /\.(js|mjs|cjs|jsx|py|sh)$/.test(f.path))
    .map((f) => ({ path: f.path, line: 1, message: "TypeScript(.ts)로 쓴다. Node가 바로 실행한다" }));
}

const strictOptions = ["strict", "noUncheckedIndexedAccess", "exactOptionalPropertyTypes", "erasableSyntaxOnly", "verbatimModuleSyntax"];
const includedFolders = ["features", "skills", "tools"];

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

export function strictConfig(repo: Repo): Hit[] {
  const file = repo.files.find((f) => f.path === "tsconfig.json");
  if (file === undefined) return [{ path: "tsconfig.json", line: 0, message: "tsconfig.json이 없다. strict 옵션을 켠 tsconfig.json을 루트에 둔다" }];
  const config: unknown = ts.parseConfigFileTextToJson(file.path, file.text).config;
  const options = field(config, "compilerOptions");
  const at = (key: string): number => {
    const i = file.text.indexOf(`"${key}"`);
    return i < 0 ? 1 : file.text.slice(0, i).split("\n").length;
  };
  const hits: Hit[] = strictOptions.filter((key) => field(options, key) !== true)
    .map((key) => ({ path: file.path, line: at(key), message: `compilerOptions.${key}를 true로 둔다` }));
  if (field(config, "exclude") !== undefined) hits.push({ path: file.path, line: at("exclude"), message: "exclude를 지운다. 검사에서 빠지는 파일을 두지 않는다" });
  if (JSON.stringify(field(config, "include")) !== JSON.stringify(includedFolders)) {
    hits.push({ path: file.path, line: at("include"), message: `include를 ${JSON.stringify(includedFolders)}로 둔다` });
  }
  return hits;
}
