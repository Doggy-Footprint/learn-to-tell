# 자기 개선 루프

사용자가 자동 QA와 개선 루프를 요청할 때 따른다.

## 목표와 멈춤 조건

루프는 무엇이 나아졌는지 재는 잣대가 있을 때만 돈다. iteration을 시작하면 다음을 먼저 그 iteration의 RUN-GUIDE.md에 적는다.

- 고칠 대상과 잣대. 한 iteration은 둘 중 하나만 고친다. 잣대를 고쳤으면 기준선을 다시 잰다.
- 지표, 나아지는 방향, 잡음의 크기.
- 멈춤 조건. 목표값과 최소 시도 횟수를 함께 적어 확인할 수 있게 쓴다.

같은 단계가 세 번 연속 실패하면 멈추고 이유를 기록한다. 멈춤 조건을 느슨하게 고쳐서 멈추지 않는다.

## 스스로 정하는 것

되돌릴 수 있는 결정은 스스로 내리고 기록한다. 되돌릴 수 없는 일은 하지 않는다. 기록하고 다른 일로 넘어간다.

- push, merge, 공유 브랜치 force-push.
- `.claude-plugin/plugin.json`의 version 변경. master에 들어가면 npm에 배포된다.
- 데이터 삭제, 외부 메시지.

## guardrail

루프 브랜치 이름은 `loop/<이름>` 꼴이다. 커밋 전에 `node tools/lint/main.ts --since <부모 브랜치> --loop`를 돌린다. PR이면 CI가 같은 검사를 돈다. `--loop`는 guardrail 파일 변경과 `Cross-unit:`, `Test-removed:` trailer를 막는다. guardrail 목록은 `tools/lint/units.ts`의 `guardrails`다.

guardrail 파일을 고쳐야 하면 `.wt/<iteration-name>/patches/`에 패치를 남기고 기록한 뒤 다른 일로 넘어간다. 사람을 기다리지 않는다.

PR의 CI는 그 PR이 가진 workflow 파일로 돈다. 그래서 CI 파일을 고친 PR은 이 검사를 끌 수 있다. lint는 그런 변경을 보고하지만, 막는 것은 사람의 검토다.

## 기록

iteration마다 `.wt/<iteration-name>/` 폴더를 쓴다. git은 .wt 폴더를 무시한다.

- RUN-GUIDE.md. 대화 요약에 기대지 않고 일을 이어 갈 지시.
- TODO.md. 할 일과 사람 대기 항목.
- log.tsv. 결정마다 한 줄을 덧붙인다. 지우거나 고치지 않는다. 틀린 줄은 바로잡는 줄을 더한다.
- queue.md. 발견한 실패 패턴. 바로 고치지 않고 쌓았다가 같은 원인이 보이면 lint 규칙이나 스킬 규칙 하나로 묶는다.
- patches. guardrail 변경 패치.

## 점검

브랜치 하나를 커밋할 때마다 pstack 원칙(poteto-mode 스킬의 Principles 절)으로 diff를 다시 읽는다. 걸린 원칙과 고친 것을 log.tsv에 적는다.
