## Project Definition

Learn to Tell은 agent와 일하는 사람이 모르는 개념을 그 자리에서 익히게 하는 스킬이다. 목표는 자세한 설명이 아니다. 나중에 키워드나 이야기 한 줄을 들으면 "아 그거!" 하고 떠올리는 것이 목표다.

이 정의는 2026-12-01 인터뷰에서 나왔다. 이전 판은 git history에 있다. 이전 판은 참고만 한다.

### 문제

- 사용자는 LLM만큼 넓게 알지 못한다. 그래서 agent에게 주는 지시에 공백이 생긴다.
- 잘 만드는 일은 어렵다. 조금 더 구체적인 말로 지시하는 일과 문제를 구체적으로 이해하는 일은 그만큼 어렵지 않다.

### 스킬을 쓰는 때

- 작업을 지시하기 전에 쓴다.
- 작업 도중에 낯선 용어나 답하기 어려운 질문을 만나면 쓴다.
- 작업과 무관하게 공부할 때 쓴다.
- 사용자가 원하는 바를 말로 잡지 못하면 agent가 먼저 제안한다.

### 배운 뒤에 사용자가 할 수 있는 일

- 대충 가리켜도 agent와 통한다.
- agent가 "A로 할까요, B로 할까요"라고 물으면 고른다.
- 선택의 trade-off를 이해한다.
- 필요한 설명을 agent에게 요청한다.

용어를 사용자가 먼저 꺼내는 것은 목표가 아니다.

### 용어

- 장면. 개념 하나를 익히는 HTML 파일 하나다.
- 컷. 장면의 한 단계다. 정지 그림 하나와 문장 하나로 이루어진다.
- 단서. 키워드 하나와 이야기 한 줄이다. 나중에 단서만 보고 장면을 떠올리는지 잰다.
- judge. 장면을 채점하는 code 검사와 LLM 검사를 함께 부르는 이름이다.
- 개선 고리. judge의 점수로 스킬을 고치는 반복이다.

## 격리 단위

격리 단위는 폴더 하나다. 단위끼리 파일을 함께 쓰지 않는다. 그래서 서로 다른 단위를 고치는 agent는 동시에 일해도 서로의 결과를 바꾸지 않는다.

- `features/<이름>/`. 기능 하나다. 지금은 `features/release/`와 `features/site/`가 있다.
- `skills/<이름>/`. 배포하는 스킬 하나다. plugin 형식이 이 위치를 정한다.
- `tools/<이름>/`. 개발 도구 하나다. 지금은 `tools/lint/`가 있다.
- 다른 도구가 위치를 정한 파일은 그 파일을 쓰는 단위에 속한다. `.claude-plugin/plugin.json`과 `.github/workflows/release.yml`은 `features/release/`에, `vercel.json`은 `features/site/`에 속한다.
- 나머지 파일은 공용이다. `package.json`, `tsconfig.json`, CI 설정, 문서가 공용이다.

새 기능은 `features/<이름>/` 폴더를 만들어 시작한다. 공용 파일에 등록하지 않는다. lint와 test가 폴더를 찾아 검사한다.

### 일하는 규칙

- 한 브랜치는 한 단위만 고친다. 공용 파일은 공용 파일만 고치는 브랜치에서 고친다.
- 여러 단위를 함께 고쳐야 하면 커밋 하나에 `Cross-unit: <이유>` trailer를 단다.
- 다른 단위의 코드는 그 단위의 `index.ts`에서만 가져온다.
- 코드는 TypeScript로 쓴다. Node가 `.ts`를 빌드 없이 실행한다.
- 테스트를 지우거나 줄이면 커밋 하나에 `Test-removed: <이유>` trailer를 단다.
- 커밋 전에 `npm run check`를 돌린다. CI도 같은 명령을 돌린다.

규칙 목록은 `npm run lint -- --rules`가 출력한다. 목록을 이 문서에 옮겨 적지 않는다. 손으로 맞추는 목록은 어긋난다.

## Automation

This rules applies when user requests automated self QA & improvement iteration loop. You don't need to read unless your requests.  
See `SELF-ITERATION-LOOP.md`.