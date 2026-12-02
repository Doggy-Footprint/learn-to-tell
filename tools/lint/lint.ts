import {
  deadPath, fileSize, noAny, noNarrativeComment, noSkip, noStub, noSuppression, noSwallow, noUnneededOptional, strictConfig, testRemoved, tsOnly,
} from "./patterns.ts";
import { readRepo, type Change, type Hit, type Repo, type RepoFile } from "./source.ts";
import { loopGuard, unitCycle, unitImport, unitPath, unitScope } from "./units.ts";

export type { Change, Owner, RepoFile, UnitId } from "./source.ts";

type Rule = { blocks: string; source: string; check: (repo: Repo) => Hit[] };

export const rules = {
  "unit-import": {
    blocks: "다른 단위의 index.ts가 아닌 파일을 가져오는 import, export from, import(), require(). 단위가 루트 파일을 가져오는 것",
    source: "FP-2.1. 옛 experiments/가 skills/learn-to-tell/server/server.mjs를 직접 가져왔고, 테스트가 kit 내부를 vm으로 돌렸다",
    check: unitImport,
  },
  "unit-cycle": {
    blocks: "단위 사이 import 그래프의 순환. 순환마다 간선 하나를 보고한다",
    source: "FP-2.2",
    check: unitCycle,
  },
  "unit-path": {
    blocks: "코드의 문자열이 다른 단위의 루트 아래 경로를 가리키는 것. 단위 루트 폴더 자체를 가리키는 것은 통과한다",
    source: "옛 서버가 site/gallery를, python 스크립트가 skills/learn-to-tell/kit을 직접 읽었다",
    check: unitPath,
  },
  "unit-scope": {
    blocks: "--since 범위의 변경이 둘 이상의 단위(루트 포함)에 걸치는 것. 커밋에 Cross-unit: <이유> trailer가 있으면 통과한다",
    source: "FP-7.3. 여러 영역에 걸친 431파일 커밋 1758a26을 e744250이 통째로 되돌렸다",
    check: unitScope,
  },
  "loop-guard": {
    blocks: "--loop 모드에서 guardrail 파일(lint, CI, 설정, 규칙 문서, plugin.json)을 고치거나 Cross-unit, Test-removed trailer를 다는 것",
    source: "FP-4.6. 사람 없이 도는 루프는 trailer를 스스로 달 수 있다. plugin.json version이 master에 들어가면 npm에 배포된다",
    check: loopGuard,
  },
  "no-suppression": {
    blocks: "@ts-ignore, @ts-expect-error, eslint-disable, noqa 같은 검사 끄기 주석. .html 파일 본문도 본다",
    source: "FP-4.3",
    check: noSuppression,
  },
  "no-skip": {
    blocks: "테스트 파일의 .skip(), .only(), .todo(), xit, xdescribe, skip·only·todo 옵션",
    source: "FP-4.2. CI 환경 변수가 있으면 테스트를 건너뛰었다",
    check: noSkip,
  },
  "test-removed": {
    blocks: "--since 범위에서 테스트 파일을 지우거나 test/it 수를 줄이는 것. 커밋에 Test-removed: <이유> trailer가 있으면 통과한다",
    source: "FP-4.2. 한도를 8500, 9500, 11500으로 올리며 한도 테스트를 지웠다(9f9c720, da3accb)",
    check: testRemoved,
  },
  "no-any": {
    blocks: "any 타입, as unknown as 이중 단언, JSON.parse(JSON.stringify(x)) 복사",
    source: "FP-4.4",
    check: noAny,
  },
  "no-swallow": {
    blocks: "빈 catch, 던지지 않고 빈 기본값을 돌려주는 catch, .catch(() => {}), .catch(() => 기본값)",
    source: "FP-1.2",
    check: noSwallow,
  },
  "no-unneeded-optional": {
    blocks: "타입 검사기로 보아 null이나 undefined가 될 수 없는 값에 쓴 ?.와 ??",
    source: "FP-1.1, FP-3.5",
    check: noUnneededOptional,
  },
  "no-stub": {
    blocks: "TODO, FIXME, XXX, HACK, '... rest' 주석과 not implemented를 던지는 코드",
    source: "FP-4.5",
    check: noStub,
  },
  "no-narrative-comment": {
    blocks: "변경 이력이나 단계를 말하는 주석(Step 1, Updated, legacy, kept for 등)과 꾸밈말 주석(robust, seamless 등)",
    source: "FP-3.2, FP-7.1, FP-7.2. 주석 정리 커밋 5개(f12e522..aefd54b)",
    check: noNarrativeComment,
  },
  "file-size": {
    blocks: "500줄이 넘는 코드 파일",
    source: "FP-2.3. kit/ltt-parts.js가 1895줄, 51번 고친 ltt-deck.js가 1244줄이 됐다",
    check: fileSize,
  },
  "dead-path": {
    blocks: ".md 파일의 상대 링크와 백틱 속 저장소 경로 중 없는 것",
    source: "Related Files의 죽은 경로 33개. 없는 tools/revise.py를 가리킨 문서",
    check: deadPath,
  },
  "ts-only": {
    blocks: ".js, .mjs, .cjs, .jsx, .py, .sh 파일",
    source: "언어 결정. 옛 저장소에 .mjs, .py, sh가 섞여 있었다",
    check: tsOnly,
  },
  "strict-config": {
    blocks: "tsconfig.json에서 strict 계열 옵션을 끄거나 exclude를 두거나 include를 features, skills, tools 밖으로 바꾸는 것",
    source: "FP-4.6",
    check: strictConfig,
  },
} satisfies Record<string, Rule>;

export type RuleId = keyof typeof rules;
export type Finding = { rule: RuleId; path: string; line: number; message: string };

export function lint(files: RepoFile[], change?: Change): Finding[] {
  const repo = readRepo(files, change);
  const ids = Object.keys(rules) as RuleId[];
  return ids
    .flatMap((rule) => rules[rule].check(repo).map((hit) => ({ rule, ...hit })))
    .sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
}
