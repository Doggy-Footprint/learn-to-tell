# 이전 세션의 기록

이 문서는 2026-12-01 세션의 기록이다. 참고용으로만 쓴다.

- 이 문서의 제안과 초안은 결정이 아니다. 사용자가 확정하지 않았다.
- 정해진 것과 결론은 [README.md](../README.md)에 있다. 이 문서와 README가 다르면 README를 따른다.
- 프로젝트의 정의는 [AGENTS.md](../AGENTS.md)에 있다.

담긴 것은 시안의 기록, 논문 조사, 측정 설계 초안과 제안이다. 논문 조사는 장면을 만드는 방법, judge를 설계하는 방법, 학습을 재는 방법을 다룬다.

논문의 수치는 본문에서 직접 읽었다. 초록만 읽은 논문은 끝의 출처 표에 표시했다. 등급은 scored-web-search가 매긴 값이다. PRIMARY는 78점 이상, SUPPORT는 62점 이상, SKIM은 46점 이상이다. SKIM 논문은 인용이 적은 미검증 preprint다. 등급이 없는 논문은 검색을 거치지 않고 바로 읽었다.

## 시안의 기록

시안 세 개에 대한 사용자의 반응이다. 시안은 모두 일회용이다.

- 정지 그림 한 장은 실패했다. 원리를 그린 그림, 일상에 빗댄 그림, 작업에 대입한 그림이 모두 같았다. 사용자는 무엇을 봐야 하는지와 그림이 무슨 말을 하는지를 알 수 없었다. 이미 아는 사람의 복습 자료로는 좋다고 했다.
- 한 컷씩 쌓으며 상황을 먼저 보여 주자 사용자가 이해했다.
- 먼저 맞혀 보기와 직접 만져 보기는 상황을 이해한 뒤에 효과가 컸다. 상황을 모르는 채로 만나면 사용자는 무엇을 해야 하는지 알 수 없었다.
- 원인은 agent가 아는 사람의 자리에서 말하는 것이다. 배우는 사람은 상황 파악부터 막힌다.
- 사용자는 이전부터 두 가지 실패를 자주 봤다. 핵심 개념의 직관이 빠진다. 글이 설명을 다 처리한다.
- 세 번째 시안은 20컷 장면이다. 장면의 규칙을 적은 문서만 읽은 agent가 만들었다. 사용자는 끝까지 상황을 파악했다.
- 세 번째 시안은 글에 강하게 의존했다. 문서에 "문장은 어디를 볼지만 말한다"는 규칙이 있었는데도 그랬다. 규칙을 글로 적는 것만으로는 이 실패를 막지 못한다고 본다. 사례 하나에서 나온 추론이다.
- 20컷은 길게 느껴졌다. "컷 하나에 새로 등장하는 것은 하나"라는 규칙을 그대로 따른 결과다.
- 맞혀 보기는 제때 나왔다. 답이 맞았는지 알려 주는 표시가 없었다.
- 세 번째 시안을 만드는 데 약 17분과 약 120k 토큰이 들었다.
- 사용자는 한 컷씩 쌓는 방식을 정한 적이 없다. 이 방식은 세 번째 시안이 쓴 방식이다.

시안이 있는 곳은 다음과 같다.

- 첫 시안. 정지 그림 세 장이다. https://claude.ai/artifact/XnT2jKgibqGsSq9RdhKqhG
- 두 번째 시안. 같은 그림을 세 가지 순서로 보여 준다. https://claude.ai/artifact/Gmao6EEJRmvJnNgjgQ539D
- 세 번째 시안. 20컷 장면이다. https://claude.ai/artifact/3zuERNeirB4bsjR2YqjTef
- `skills/learn-to-tell/`. 세 번째 시안을 만들 때 쓴 규칙 문서와 장면 뼈대다.

시안의 원본 파일과 화면 캡처는 임시 폴더에 있었고 재부팅으로 사라졌다. 게시한 페이지만 남아 있다.

## 논문 조사의 결론 여섯 가지

1. judge의 기준 문장을 고쳐서는 거의 나아지지 않는다. 출력 순서, 판정 형태, 반복 횟수를 바꿔야 나아진다.
2. 단독 채점은 예와 아니오로 답하는 항목으로 쪼갠다. 판끼리의 비교는 쌍 비교가 결함을 가장 잘 잡는다. 다만 쌍 비교는 같아야 하는 두 개에서도 한쪽을 고른다.
3. 그림을 보는 judge는 그림보다 글을 믿는다. 그림이 없는 것을 그림이 어긋난 것보다 못 알아챈다.
4. judge는 쓰기 전에 결함을 넣어 검출률을 잰다. 2026년 모델도 방식에 따라 넣은 결함의 12%에서 56%를 놓친다.
5. 개선 고리는 judge의 틀린 방향을 그대로 따라간다. code 검사, 남겨 둔 주제, 미끼 사례가 judge보다 우선해야 한다.
6. 모델에게 모르는 척을 시켜 학습을 재는 방법은 거르는 용도로만 통한다. 학습의 측정은 사람이 읽기 전과 후에 푸는 같은 문항이다.

## 장면을 만드는 쪽

### 모델이 프롬프트 문장보다 크게 작용한다

Generative UI는 프롬프트 하나로 HTML 페이지 하나를 만든다. 구성은 도구 서버, 약 3천 단어의 시스템 지침, 생성 뒤에 오류를 고치는 후처리기다. 평가는 사람의 쌍 비교뿐이다. 학습 효과는 재지 않았다.

| 비교 | 수치 |
| --- | --- |
| markdown 답보다 선호된 비율 | 82.8% |
| 글만 있는 답보다 선호된 비율 | 97.0% |
| 전문가가 만든 사이트와의 비교 | 전문가 선호 50.0%, 생성물 선호 35.3% |
| 모델을 바꿀 때의 ELO | Gemini 2.0 Flash-Lite 1183.0, Gemini 3 1706.7 |
| 프롬프트를 바꿀 때의 ELO | 전체 1553.2, 최소 1496.0, 철학 부분 제거 1450.8 |
| 출력 오류율 | Gemini 2.5 이상 0%, 2.0 Flash 29%, 2.0 Flash-Lite 60% |

- 전문가 사이트는 건당 100~130달러와 3~5시간이 들었다.
- 생성에는 1~2분이 걸린다.
- 지침에는 "긴 글을 피하고 상호작용과 시각 요소를 쓰라"는 조항이 있다. 기능을 12개쯤 떠올린 뒤 걸러 넣으라는 절차도 있다.
- 후처리기는 JS 구문 오류, Tailwind 문제, 없는 asset 참조 같은 흔한 오류를 code로 고친다.

프롬프트 문장을 고쳐 얻는 차이가 작다는 해석은 추론이다. 모델 비교와 프롬프트 비교는 서로 다른 표에서 나왔다.

### 계획 단계가 가장 크게 작용한다

Code2Video는 교육 영상을 Manim code로 만든다. 구성 요소를 하나씩 뺀 결과는 다음과 같다. 모델은 GPT-4.1이다.

| 조건 | 미적 점수 | 퀴즈 점수 |
| --- | --- | --- |
| 전체 | 79.0 | 82.0 |
| 계획 단계 제거 | 38.1 | 40.5 |
| 외부 자료 제거 | 68.1 | 52.0 |
| 위치 격자 제거 | 69.2 | 55.2 |
| 검토 단계 제거 | 72.5 | 60.7 |

- 화면을 6×6 칸으로 나눠 위치를 지정하게 하자 배치 점수가 45.2에서 82.8이 됐다. 4×4는 76.1이고 8×8은 77.2다.
- Claude Opus 4.1로 영상 하나를 만드는 데 13.8분과 43.1K 토큰이 들었다.
- 사람 40명의 실험에서 16.9분짜리 3Blue1Brown 영상은 퀴즈 78.8점, 끝까지 볼 의향 36.2였다. 2.0분짜리 생성 영상은 퀴즈 80.3점, 끝까지 볼 의향 64.0이었다.

### 단계로 나눈 설명이 글보다 낫다

- Interactive Explanation은 125명에게 추론 설명의 오류를 찾게 했다. 정확도는 그래프형 85.6%, 글 73.5%였다. 차이는 p=0.003, 효과 크기 0.51이다. 걸린 시간의 차이는 유의하지 않았다.
- 이 논문은 서로 다른 세 분석에 같은 통계값을 적었다. 전체 검정 수치는 믿기 어렵다. 잰 것은 검증 정확도이고 학습이 아니다.
- Learn Your Way는 학생 60명을 둘로 나눠 한 단원을 배우게 했다. 3일 뒤 시험을 58명이 마쳤다. 즉시 시험과 3일 뒤 시험 모두 p=0.03으로 높았다. 점수 값은 본문에 없고 그림에만 있다.

## 글을 읽는 judge

### 구조를 바꾸면 나아진다

| 선택 | 수치 | 출처 |
| --- | --- | --- |
| 둘을 놓고 고르게 한다 | 단독 채점보다 사람과의 일치가 평균 8.0%p 높다 | WebDevJudge |
| 단독 채점은 예와 아니오 항목으로 쪼갠다 | 예와 아니오 항목이 5점 척도보다 크게 낫다 | WebDevJudge |
| 원자 단위의 예와 아니오 질문으로 검증한다 | Gemini-2.5-Pro가 사람과 r=0.90 | IGenBench |
| 척도를 쓴다면 0-5로 한다 | 0-5가 사람과 가장 맞고 0-10이 가장 나쁘다 | Grading Scale |
| 근거를 먼저 쓰고 판정을 나중에 쓴다 | 정확 일치 42.6%에서 51.9%, 평균 오차 0.72에서 0.57 | Not an Oracle |
| 여러 번 돌려 평균을 낸다 | 5회 평균이 한 번의 결정적 출력보다 사람과 더 맞다 | Design Choices 2025 |
| 여러 번 돌려 다수결을 낸다 | 3회 다수결이 한 번보다 정확하다 | Rating Roulette |
| 항목과 선택지의 순서를 섞는다 | 선택지 위치로 점수가 쏠리고 방향은 모델마다 다르다 | Pointwise or Pairwise |
| judge 모델을 2~3개 쓴다 | 변동의 가장 큰 원인이 모델이다 | Design Choices 2026 |

### 문장을 다듬는 것은 통하지 않는다

- 기준 문장을 네 번 고친 효과는 0 이하였다. 점수 정의를 조이고, 결함별 상한을 넣고, 추론 블록을 넣었다. 정확 일치는 46.3%에서 42.6~46.3%가 됐다. 출처는 Not an Oracle이다.
- 자세한 프롬프트는 정확도를 거의 바꾸지 못하고 judge를 28.9%p 더 엄하게 만들었다. 모델을 바꾸면 관대함이 최대 56.1%p 달라졌다. 대상은 GPT-5.5, Claude Sonnet 5, Gemini 3.7 Flash를 포함한 10개 모델이다. 출처는 Design Choices 2026이다.
- 추론 노력을 낮춰도 정확도와 관대함이 달라지지 않았다. 출처는 Design Choices 2026이다.
- 기준이 분명하면 추론을 쓰게 하든 안 하든 사람과의 일치가 비슷했다. 출처는 Design Choices 2025다.
- temperature를 0으로 두면 흔들림은 없어지고 정확도가 떨어진다. 출처는 Rating Roulette이다.
- 쌍 비교에서는 기준 없이 물어도 기준을 준 것과 일치율이 비슷했다. 출처는 WebDevJudge다.

2025년 모델의 단독 채점에서는 기준이 중요했다. GPT-4o에서 기준을 빼면 사람과의 상관이 0.666에서 0.591로 떨어졌다. 출처는 Design Choices 2025다.

### judge는 같은 입력에도 다르게 답한다

- 같은 설정으로 3회 돌린 judge의 자기 일치는 MT-Bench에서 0.265, 0.507, 0.563이었다. 모델은 Llama 3.1, Deepseek-R1, Qwen 3이다. 기준선은 0.8이다.
- 정확도는 일치를 부풀린다. 같은 사람 사이의 자료가 정확도로는 0.827이고 우연을 보정한 지표로는 0.478이었다.
- 출처는 둘 다 Rating Roulette이다.

### judge가 사람에 못 미치는 지점

WebDevJudge는 웹 구현 쌍 654개에 대한 사람의 선호를 judge가 맞히는지 쟀다.

- 가장 좋은 judge가 70.34%였다. 사람끼리는 80%를 넘는다.
- 순서를 무시하라고 지시해도 위치 편향이 남았다.
- judge는 같은 기능을 다른 이름으로 구현한 것을 불합격시켰다.
- code만 읽는 judge는 재현율이 높고 정밀도가 낮았다. 페이지를 조작하는 agent judge는 정밀도가 높고 재현율이 낮았다.

## 그림을 보는 judge

### 그림보다 글을 믿는다

- 그림을 빼도 judge의 정확도가 조금만 떨어졌다. 더 자세한 답이 그림과 어긋날 때 정확도가 40.6~59.0% 떨어졌다. 모델은 GPT-4o, Gemini-2.5-Flash, LLaVA 계열이다. 출처는 Judge Without Seeing이다.
- 10개 VLM이 글과 그림이 어긋날 때 글을 믿었다. 출처는 Words or Vision이다.

MM-JudgeBias는 26개 모델의 그림 반영 정도를 쟀다. 값이 높을수록 judge가 바뀐 그림을 점수에 반영했다는 뜻이다.

| judge | 그림을 검은 화면으로 바꿈 | 그림을 무관한 것으로 바꿈 |
| --- | --- | --- |
| Gemini-3-Pro, 추론 켬 | 0.912 | 0.955 |
| Gemini-2.5-Pro, 추론 켬 | 0.751 | 0.904 |
| Claude-Opus-4.5, 추론 켬 | 0.680 | 0.959 |
| Claude-Opus-4.5, 추론 끔 | 0.539 | 0.973 |
| Claude-Sonnet-4.5, 추론 켬 | 0.556 | 0.905 |
| Claude-Haiku-4.5, 추론 켬 | 0.291 | 0.809 |
| o3, 추론 켬 | 0.276 | 0.337 |
| GPT-5.1, 추론 켬 | 0.192 | 0.296 |

저자들은 judge가 모순을 찾는 일보다 필요한 정보가 없음을 알아채는 일을 더 못한다고 적었다.

### 2026년 모델도 넣은 결함을 놓친다

Focus는 결함 4,000여 개를 40개 범주로 넣고 네 모델을 쟀다. 모델은 gemini-3.1-pro, gpt-5.4, claude-Opus-4.6, Qwen3.5-397B다. 범위는 네 모델의 최소와 최대다. 앞의 값은 그림에 대한 글 답을 채점하는 과제이고, 뒤의 값은 생성된 그림을 채점하는 과제다.

| 방식 | 넣은 결함을 놓친 비율 | 해가 없는 차이에 판정을 유지한 비율 |
| --- | --- | --- |
| 단독 채점, 기준 없음 | 32~44%, 46~55% | 43~68% |
| 단독 채점, 평가 축 명시 | 25~33%, 33~47% | 26~60% |
| 쌍 비교, 평가 축 명시 | 12~16%, 18~26% | 11~22% |
| 기준 답과 대조 | 15~22%, 22~30% | 17~36% |

- 쌍 비교는 결함을 가장 잘 잡는다. 둘이 같아야 하는 경우의 80% 안팎에서도 한쪽을 골랐다.
- 미세한 구성 오류와 공간 오류에 약했다.
- judge가 근거 글에서 결함을 알아채고도 점수를 내리지 않은 경우가 있었다. FBI도 글 judge에서 같은 현상을 보고했다.
- 추론 예산을 최대로 올리면 쌍 비교가 나빠졌다. MM-JudgeBias에서는 추론이 도움이 됐다. 두 결과가 엇갈린다.
- Focus는 SKIM 등급이다. 쌍 비교가 결함을 더 잘 잡는다는 방향은 WebDevJudge와 같다.

### 화면과 시각물을 채점한 사례

| 사례 | 수치 | 출처 |
| --- | --- | --- |
| 화면, 기준 화면, 체크리스트를 준 judge | 사람과 0.88 | InteractScience |
| 화면과 체크리스트를 준 judge | 사람과 0.82 | InteractScience |
| 화면만 준 judge | 사람과 0.74 | InteractScience |
| 화면과 기준 화면을 준 judge | 사람과 0.38 | InteractScience |
| code만 준 judge | 사람과 0.14 | InteractScience |
| code만 준 judge의 쌍 일치 | 79.06% | ArtifactsBench |
| 화면 1장을 더한 judge의 쌍 일치 | 87.10% | ArtifactsBench |
| 조작 전, 중, 후 화면 3장을 더한 judge의 쌍 일치 | 90.95% | ArtifactsBench |
| 화면만 준 judge의 쌍 일치 | 74.94% | ArtifactsBench |
| 그림 관련성을 점수로 매긴 judge | 사람과 0.72 | TheoremExplainAgent |
| 요소 배치를 점수로 매긴 judge | 사람과 0.42 | TheoremExplainAgent |
| 정확성, 논리 흐름, 시각 일관성을 점수로 매긴 judge | 사람과 0.14, 0.16, 0.17 | TheoremExplainAgent |
| 영상의 배치 점수 | VLM 90.6, 사람 60.2 | Code2Video |
| 시각화 품질을 점수로 매긴 GPT-5 | 전문가와 0.428 | VisJudge-Bench |
| 4점 척도의 비유 평가 | judge와 전문가 0.66, 0.67 | ANVIL |
| 같은 평가를 합격과 불합격으로 묶음 | judge와 전문가 1.00, 0.81 | ANVIL |

- InteractScience의 표본은 사람이 채점한 출력 30개다. ArtifactsBench의 표본은 질의 280개와 모델 6개다.
- ANVIL의 자료는 합격 사례가 대부분이다. 저자들은 judge를 완전히 검증하지 못했다고 적었다.
- 전문 디자이너 20명 사이의 선호 일치는 0.25였다. 출처는 DesignPref다.
- Code2Video의 저자들은 사람이 짧은 가림에도 민감하고 VLM은 놓친다고 적었다.

## judge를 검증하는 법

- **결함 주입.** FBI는 답 2,400개에 22개 범주의 결함을 넣었다. 글 judge 5개가 평균 절반 이상을 놓쳤다.
- **사람과의 대조.** alt-test는 주석자 3명 이상과 사례 50~100개를 권한다. 이 프로젝트의 사람은 한 명이다.
- **편향 보정.** 사람이 라벨을 단 보정 묶음에서 judge의 민감도와 특이도를 재고, 그 값으로 judge의 합격률을 보정한다. 출처는 Correctly Report다.
- **작은 표본.** 사례가 수백 개에 못 미치면 중심극한정리로 만든 구간이 너무 좁다. Wilson 구간이나 Bayesian 구간을 쓴다. 출처는 Don't Use the CLT다.
- **고르는 일.** 전체 상관이 0.47인 judge가 같은 질문의 후보 넷 중 최선을 고를 때는 가능한 이득의 21.0%만 건졌다. 같은 질문 안의 상관은 0.27이었고, 쌍의 67%가 동점이었다. 쌍 비교로 바꾸자 21.1%가 61.2%가 됐다. 출처는 Selection Audit이다.
- **한계.** judge가 평가 대상보다 정확하지 않으면 사람 라벨을 절반까지만 줄일 수 있다. 출처는 Twice the Data다.

## 개선 고리 안의 judge

Not an Oracle은 프롬프트 자동 개선을 몇 달 운영한 한 조직의 보고다. SUPPORT 등급이다.

| 실패 | 수치 |
| --- | --- |
| 최적화가 judge가 좋아하는 어휘를 흉내 냈다 | 통과율 23.1%에서 80.0%, 실제 정밀도는 그대로 |
| 채점 파서가 오류를 기본값 3점으로 덮었다 | 망가진 프롬프트가 우승했다 |
| judge를 15개 사례에 맞췄다 | 일치 80%가 전체 54개에서는 51.9% |
| agent가 남아 있던 정답 파일을 읽었다 | 100%로 보고됐고 격리 환경에서는 68.1% |
| 틀린 정답 라벨이 하나 있었다 | 최적화가 옳은 규칙을 지웠다 |

이 보고가 쓴 대책은 다음과 같다.

- code 검사의 결과가 judge의 승인보다 우선한다.
- 남겨 둔 묶음은 처음에 한 번 나누고 고정한다. 고치는 agent는 그 묶음의 통과율만 받는다.
- 통과할 수 없는 미끼 사례를 넣는다. 만점이 나오면 누출을 조사한다.
- 한 번에 고치는 양을 제한한다.
- 사례의 문장을 베낀 예시를 금지한다.

Topic-Disjoint는 항목별 피드백이 남겨 둔 주제로의 전이를 만들었다고 보고한다. 점수 하나로 합치면 전이가 음수였다. SKIM 등급이고 초록만 읽었다.

## 학습을 재는 법

### 모르는 척은 샌다

- 초등학생 2,359명의 실제 정답률은 0.687이다. "5학년처럼 답하라"고 시킨 2026년 모델은 0.98에 가까웠다. 모델이 유능할수록 사람과 더 멀어졌다. 출처는 5th Grader다.
- 프롬프트로 지식을 막으면 직접 물은 사실은 82.5% 막힌다. 뜻이 바뀐 말은 70.0% 막힌다. 인과로 이어진 지식은 19.2%만 막힌다. 모델은 GPT-4o 세대다. 출처는 Rewind Time이다.
- 학습자 역할 발화 3,339개에서 위반의 대부분이 너무 잘 아는 쪽이었다. 재발률은 단일 질문 61.7%, 여러 턴의 대화 90.0%였다. 추론 노력을 높여도 줄지 않았다. 출처는 Competence Leakage다.

### 퀴즈로 재는 방법들

Code2Video의 TeachQuiz는 프롬프트로 개념을 막은 모델에게 영상을 보여 주고 4지선다 10문항을 풀게 한다.

| 조건 | 점수, 모델 세 개 |
| --- | --- |
| 막은 상태 | 5.0 |
| 영상 전체 | 85.0 ~ 91.0 |
| 글만 | 22.1 ~ 27.2 |
| 그림만 | 72.1 ~ 76.6 |
| 무관한 영상 | 2.0 ~ 5.0 |

- 이 judge를 사람과 대조한 통계는 논문에 없다. 논문의 r=0.971은 사람의 미적 점수와 사람의 퀴즈 점수 사이의 값이고 점이 다섯 개다.
- 막은 상태의 5.0은 직접 묻는 문항이어서 나온 값일 수 있다. Rewind Time에 기댄 추론이다.
- PaperQuiz는 VLM 독자 6개가 포스터만 보고 100문항을 풀게 한다. 사람과의 대조는 한 명과 논문 5편이다.

### 사람의 전후 문항이 측정이다

KnowledgeGain은 읽기 전과 후에 같은 문항을 풀게 하고 정답률의 차이를 잰다. 문항에는 "모르겠다" 선택지가 있다. 대학생 30명, 주제 30개, 180문항으로 검증했다.

- 모델에게 그냥 풀게 하면 지나치게 정확하고 "모르겠다"를 고르지 않는다.
- 역할 지시만으로는 거의 달라지지 않았다.
- 글을 보면서 답하지 못하게 하고 짧은 기억 메모만으로 답하게 하자 과한 정확도가 줄었다.
- "모르겠다" 선택지와 확률로 답하는 방식이 사람의 분포에 가장 가깝게 만들었다.
- 가상 독자의 주제별 향상은 사람의 주제별 향상과 약하게만 상관됐다.
- 가상 독자로 걸러 낸 글은 사람의 향상을 높였다. p=.048이다.
- 품질 점수를 매기는 LLM judge는 사람의 학습 향상을 재현하지 못했다.

Video-MMMU는 영상을 보기 전에 못 풀던 문제를 본 뒤에 푸는 정도를 잰다. 사람의 향상 지표는 36.5%였고 가장 좋은 모델도 그보다 낮았다.

## 측정 설계 초안

논문 조사 전에 쓴 초안이다. 사용자가 확정하지 않았다.

- judge의 검사는 결함 주입으로 먼저 검증한다. 주입한 결함을 잡지 못하는 검사는 개선 고리에 쓰지 않는다. judge를 고칠 때마다 결함 주입을 다시 돌린다.
- 장면 쌍 비교는 judge의 선호가 사용자의 선호와 맞는지 확인하는 데 쓴다. 쌍의 일부는 judge를 조정하는 데 쓰지 않고 남겨 둔다.
- 매일의 장면에서는 사용자가 막힌 컷을 기록한다. judge가 같은 컷을 잡았는지 이 기록과 대조한다.
- 장기 기억 기록은 개선 고리를 움직이지 않는다. judge 점수가 오를 때 기억도 좋아지는지를 점검하는 데 쓴다. 장면이 하루에 하나라서 신호가 느리다.
- 스킬을 고치는 agent는 judge의 통과 기준과 남겨 둔 주제를 고치지 못한다.
- 첫 라운드 전에, 같은 스킬로 장면을 다시 만들 때 점수가 얼마나 흔들리는지 잰다. 주제 수는 그 폭을 보고 정한다.

## 측정 설계에 대한 제안

정해진 것은 없다. 초안의 네 가지는 논문 조사와 같은 방향이다. 네 가지는 결함 주입을 먼저 하기, 쌍의 일부를 남겨 두기, judge의 통과 기준을 잠그기, 재실행의 흔들림을 재기다.

논문 조사가 더하는 제안은 다음과 같다.

1. 한 장면의 검사는 컷 계획에서 만든 예와 아니오 항목으로 한다. 근거는 WebDevJudge, IGenBench, InteractScience다.
2. judge가 근거를 먼저 쓰고 판정을 나중에 쓰게 한다. 근거는 Not an Oracle이다.
3. judge를 3회 돌려 다수결로 합친다. temperature를 0으로 두지 않는다. 근거는 Rating Roulette이다.
4. 판끼리의 비교는 쌍 비교로 한다. 순서를 바꾼 두 번과 반복에서 모두 같은 쪽을 골랐을 때만 승으로 친다. 나머지는 무승부로 둔다. 근거는 Focus와 WebDevJudge다.
5. 같은 장면에 해가 없는 변형만 준 쌍으로 judge의 거짓 선호율을 잰다. 근거는 Focus다.
6. 겹침과 배치는 code가 검사한다. 근거는 Code2Video와 TheoremExplainAgent다.
7. 논리 흐름과 이해도를 점수 항목으로 묻지 않는다. 근거는 TheoremExplainAgent와 KnowledgeGain이다.
8. 그림만 남긴 화면과 글만 남긴 화면을 따로 judge에 준다. 근거는 TeachQuiz의 대조 조건과 Judge Without Seeing이다. 이 제안은 추론이다.
9. 결함 주입 목록에 "그림을 빈 화면으로 바꾸기"를 넣는다. 판정이 뒤집히지 않으면 그 judge는 글만 읽은 것이다. 근거는 MM-JudgeBias다.
10. 조작이 있는 컷은 조작 전, 중, 후 화면을 함께 준다. 근거는 ArtifactsBench다.
11. 사용자의 쌍은 같은 주제 안에서 고르는 정답률로 쓴다. 구간은 Wilson 또는 Bayesian으로 낸다. 근거는 Selection Audit과 Don't Use the CLT다.
12. 채점 파서의 실패는 기본값이 아니라 실패로 처리한다. 미끼 사례를 하나 둔다. 근거는 Not an Oracle이다.
13. 스킬을 고치는 agent에게 항목별 결과를 준다. 점수 하나로 합치지 않는다. 근거는 Topic-Disjoint다.
14. 가상의 학습자는 거르는 용도로만 쓴다. 장면을 본 뒤 기억 메모만으로 답하게 하고, "모르겠다"를 두고, 보기 전에 이미 맞히는 문항은 뺀다. 근거는 KnowledgeGain이다.
15. 사용자가 장면 앞뒤로 같은 문항 서너 개를 푼다. 사용자가 정한 기록은 장기 기억의 자기 표시뿐이다. 이 제안을 더할지는 사용자가 정한다.

## 확인하지 못한 것

- Focus 표의 열이 어느 모델인지는 변환한 텍스트에서 사라졌다. 모델별 수치는 적지 못했다.
- MM-JudgeBias 지표의 정의는 본문 한 줄로만 확인했다.
- Learn Your Way의 점수 값은 그림에만 있다.
- PRISM은 초록의 수치만 있고 전문을 찾지 못했다. 이 문서에 쓰지 않았다.
- 학습 효과를 재는 judge를 사람과 대조한 논문은 KnowledgeGain 하나다.
- claude.ai와 Claude Code가 artifact를 만드는 방식은 이 문서에 넣지 않았다. 공식 문서를 agent가 요약한 내용이어서 직접 확인하지 않았다.
- 논문 원문은 보관하지 않았다. 아래 링크에서 다시 받는다.
- 논문의 결과는 이 프로젝트에서 다시 재지 않았다.

## 출처

검색은 네 번 돌렸다. 189편을 찾았고, 122편이 인용 가능 등급을 받았고, 23편을 걸러 냈고, 36편을 읽었다. 표의 처음 7편은 검색 전에 직접 읽었고 36편에 들어 있지 않다. 그중 InteractScience와 ANVIL은 뒤의 검색에서 등급을 받았다.

| 이름 | 논문 | 등급 | 읽은 범위 |
| --- | --- | --- | --- |
| Generative UI | [Generative UI: LLMs are Effective UI Generators](https://arxiv.org/abs/2604.09577) | 없음 | 본문 |
| Code2Video | [Code2Video](https://arxiv.org/abs/2510.01174) | 없음 | 본문 |
| InteractScience | [InteractScience](https://arxiv.org/abs/2510.09724) | PRIMARY 83 | 본문 |
| TheoremExplainAgent | [TheoremExplainAgent](https://arxiv.org/abs/2502.19400) | 없음 | 본문 |
| Interactive Explanation | [Improving Human Verification of LLM Reasoning through Interactive Explanation Interfaces](https://arxiv.org/abs/2510.22922) | 없음 | 본문 |
| Learn Your Way | [Towards an AI-Augmented Textbook](https://arxiv.org/abs/2509.13348) | 없음 | 본문 |
| ANVIL | [ANVIL](https://arxiv.org/abs/2605.16295) | PRIMARY 78 | 본문 |
| WebDevJudge | [WebDevJudge](https://arxiv.org/abs/2510.18560) | PRIMARY 87 | 본문 |
| ArtifactsBench | [ArtifactsBench](https://arxiv.org/abs/2507.04952) | PRIMARY 92 | 본문 |
| VisJudge-Bench | [VisJudge-Bench](https://arxiv.org/abs/2510.22373) | PRIMARY 89 | 본문 |
| IGenBench | [IGenBench](https://arxiv.org/abs/2601.04498) | PRIMARY 88 | 본문 |
| Judge Without Seeing | [When Vision-Language Models Judge Without Seeing](https://arxiv.org/abs/2604.17768) | PRIMARY 84 | 본문 |
| MM-JudgeBias | [MM-JudgeBias](https://aclanthology.org/2026.acl-long.1162/) | PRIMARY 88 | 본문 |
| Focus | [Seeing Isn't Believing: Uncovering Blind Spots in Evaluator Vision-Language Models](https://arxiv.org/abs/2604.21523) | SKIM 57 | 본문 |
| Words or Vision | [Words or Vision: Do Vision-Language Models Have Blind Faith in Text?](https://arxiv.org/abs/2503.02199) | PRIMARY 93 | 초록 |
| DesignPref | [DesignPref](https://arxiv.org/abs/2511.20513) | SUPPORT 66 | 초록 |
| Design Choices 2025 | [An Empirical Study of LLM-as-a-Judge: How Design Choices Impact Evaluation Reliability](https://arxiv.org/abs/2506.13639) | PRIMARY 90 | 본문 |
| Design Choices 2026 | [How Much Do LLM-as-a-Judge Design Choices Matter?](https://arxiv.org/abs/2610.05094) | SKIM 55 | 본문 |
| Grading Scale | [Grading Scale Impact on LLM-as-a-Judge](https://arxiv.org/abs/2601.03444) | PRIMARY 90 | 본문 |
| Rating Roulette | [Rating Roulette: Self-Inconsistency in LLM-As-A-Judge Frameworks](https://arxiv.org/abs/2510.27106) | PRIMARY 90 | 본문 |
| Pointwise or Pairwise | [Am I More Pointwise or Pairwise?](https://arxiv.org/abs/2602.02219) | PRIMARY 84 | 초록 |
| Not an Oracle | [LLM-as-a-Judge Is Not an Oracle](https://arxiv.org/abs/2609.02246) | SUPPORT 65 | 본문 |
| Topic-Disjoint | [Reflective Prompt Optimization of a Deep-Research Agent](https://arxiv.org/abs/2610.12601) | SKIM 55 | 초록 |
| FBI | [Finding Blind Spots in Evaluator LLMs with Interpretable Checklists](https://arxiv.org/abs/2406.13439) | PRIMARY 83 | 본문 |
| alt-test | [The Alternative Annotator Test](https://arxiv.org/abs/2501.10970) | PRIMARY 93 | 본문 |
| Correctly Report | [How to Correctly Report LLM-as-a-Judge Evaluations](https://arxiv.org/abs/2511.21140) | PRIMARY 91 | 본문 |
| Don't Use the CLT | [Position: Don't Use the CLT in LLM Evals With Fewer Than a Few Hundred Datapoints](https://arxiv.org/abs/2503.01747) | PRIMARY 88 | 본문 |
| Selection Audit | [arXiv 2603.12520](https://arxiv.org/abs/2603.12520) | SUPPORT 68 | 초록 |
| Twice the Data | [Limits to scalable evaluation at the frontier: LLM as Judge won't beat twice the data](https://arxiv.org/abs/2410.13341) | PRIMARY 90 | 초록 |
| KnowledgeGain | [KnowledgeGain](https://arxiv.org/abs/2605.31099) | PRIMARY 78 | 본문 |
| 5th Grader | ["Act Like a 5th Grader" is Not Enough](https://arxiv.org/abs/2608.30033) | PRIMARY 78 | 본문 |
| Rewind Time | [Can Prompts Rewind Time for LLMs?](https://arxiv.org/abs/2510.02340) | PRIMARY 83 | 본문 |
| Competence Leakage | [Too Smart for Its Own Good?](https://arxiv.org/abs/2611.34042) | PRIMARY 88 | 본문 |
| PaperQuiz | [Paper2Poster](https://arxiv.org/abs/2505.21497) | PRIMARY 90 | 본문 |
| Video-MMMU | [Video-MMMU](https://aclanthology.org/2026.acl-long.1281/) | PRIMARY 88 | 초록 |
