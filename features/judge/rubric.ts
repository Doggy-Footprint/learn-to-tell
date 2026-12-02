export type Intent = { concept: string; knows: string; decision: string };

// A cut check is asked once per cut. A change check compares a cut with the one before, so cut 1 skips it.
type CutCheck = { scope: "cut"; change: boolean; many: boolean; problem: string };
type SceneCheck = { scope: "scene"; problem: string };

export const checks = {
  unintroduced: {
    scope: "cut",
    change: false,
    many: true,
    problem: "화면(제목, 그림, 문장)에 이 컷이나 앞 컷이 소개하지 않았고 배우는 사람이 이미 아는 것에도 없는 용어, 숫자, 기호, 도형, 색이 있다. 소개란 그것이 무엇을 가리키는지 그림이나 문장이 보여 준 것이다. 하나마다 항목 하나를 쓴다",
  },
  "many-new": {
    scope: "cut",
    change: true,
    many: false,
    problem: "앞 컷에 없던 것이 둘 이상 새로 나왔다. 새로 나온 것을 모두 적는다",
  },
  "text-carries": {
    scope: "cut",
    change: true,
    many: false,
    problem: "그림을 가리고 문장만 읽어도 앞 컷에서 무엇이 바뀌었고 그것이 무슨 뜻인지 알 수 있다. 문장이 설명을 다 하고 그림은 거들기만 한다",
  },
  "picture-silent": {
    scope: "cut",
    change: true,
    many: false,
    problem: "문장을 가리고 그림만 보면 앞 컷과 무엇이 달라졌는지 보이지 않는다",
  },
  guess: {
    scope: "scene",
    problem: "답을 보기 전에 다음에 일어날 일을 맞혀 보게 하는 컷이 없다. 또는 그 선택지가 앞 컷 화면에 아직 나오지 않은 말이나 것을 쓴다. 또는 바로 다음 컷이 답을 그림이 아니라 문장으로 보여 준다",
  },
  touch: {
    scope: "scene",
    problem: "배우는 사람이 직접 바꿔 보고 그림이 다시 그려지는 컨트롤(버튼, 슬라이더)이 어느 컷에도 없다. 맞혀 보기 선택지와 이전, 다음 버튼은 치지 않는다. 화면은 컷을 처음 연 상태다",
  },
  cost: {
    scope: "scene",
    problem: "선택지들을 한 그림에 나란히 놓고 각 선택지가 잃는 것을 그린 컷이 없다. 또는 그런 컷에 잃는 것이 그려지지 않은 선택지가 있다",
  },
  cue: {
    scope: "scene",
    problem: "마지막 컷의 단서 이야기가 장면 속 사건이 아니라 정의다. 또는 단서 키워드가 마지막 컷 앞의 화면에서 그것이 가리키는 것과 함께 소개되지 않았다",
  },
  decision: {
    scope: "scene",
    problem: "장면이 견주는 선택지가 의도의 결정과 맞지 않는다. 결정의 선택지 하나가 장면에 없거나, 장면이 결정과 다른 것을 견준다",
  },
} as const satisfies Record<string, CutCheck | SceneCheck>;

export type CheckId = keyof typeof checks;
export type CutCheckId = { [K in CheckId]: (typeof checks)[K]["scope"] extends "cut" ? K : never }[CheckId];
export type SceneCheckId = Exclude<CheckId, CutCheckId>;
export type LlmRuleId = `llm-${CheckId}`;

const ids = Object.keys(checks) as CheckId[];
const isCut = (id: CheckId): id is CutCheckId => checks[id].scope === "cut";
export const cutIds: CutCheckId[] = ids.filter(isCut);
export const sceneIds: SceneCheckId[] = ids.filter((id): id is SceneCheckId => !isCut(id));
export const asks = (id: CutCheckId, cut: number): boolean => cut > 1 || !checks[id].change;

const text = { type: "string" };
const problem = (pointed: boolean): object => {
  const fields = {
    evidence: { type: "string", description: "판단의 근거로 화면에서 본 것" },
    problem: { type: "string", description: "무엇이 잘못됐는지 한 문장" },
    where: { type: "string", description: "화면의 어디인지. 그림의 어느 부분이나 문장의 어느 말" },
    fix: { type: "string", description: "장면을 만드는 사람이 바로 따를 수 있는 고치는 법 한 문장" },
  };
  const properties = pointed ? { cut: { type: ["integer", "null"], description: "문제가 보이는 컷 번호. 컷 하나로 가리킬 수 없으면 null" }, ...fields } : fields;
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
};
const list = (pointed: boolean, many: boolean): object => ({ type: "array", items: problem(pointed), ...(many ? {} : { maxItems: 1 }) });

export function schema(): object {
  const cutChecks = Object.fromEntries(cutIds.map((id) => [id, list(false, checks[id].many)]));
  return {
    type: "object",
    properties: {
      cuts: {
        type: "array",
        items: {
          type: "object",
          properties: { cut: { type: "integer" }, seen: { ...text, description: "이 컷 화면에 보이는 것과 앞 컷에서 바뀐 곳" }, ...cutChecks },
          required: ["cut", "seen", ...cutIds],
          additionalProperties: false,
        },
      },
      scene: {
        type: "object",
        properties: Object.fromEntries(sceneIds.map((id) => [id, list(true, false)])),
        required: sceneIds,
        additionalProperties: false,
      },
    },
    required: ["cuts", "scene"],
    additionalProperties: false,
  };
}

const bullet = (id: CheckId): string => `- ${id}: ${checks[id].problem}.`;

export function prompt(intent: Intent, cuts: number): string {
  const change = cutIds.filter((id) => checks[id].change).join(", ");
  return [
    "너는 Learn to Tell 장면을 채점한다. 장면은 개념 하나를 익히는 HTML 파일이고, 배우는 사람은 컷을 한 장씩 넘긴다. 컷 하나는 정지 그림 하나와 문장 하나다.",
    `아래에 컷 ${cuts}개가 순서대로 온다. 컷마다 "컷 N" 다음에 폭 400px로 찍은 화면이 온다. 화면 맨 위는 제목, 그 아래는 문장, 그 아래 상자는 그림이다. 마지막 컷에는 단서(키워드와 이야기 한 줄)가 있다. 이전, 다음 버튼과 "N / 전체" 쪽수는 장면 뼈대라서 채점하지 않는다.`,
    "",
    "장면의 의도",
    `- 개념: ${intent.concept}`,
    `- 배우는 사람이 이미 아는 것: ${intent.knows}`,
    `- 이 개념이 막고 있는 결정: ${intent.decision}`,
    "",
    "배우는 사람의 자리에서 본다. 배우는 사람은 이 개념을 모르고, 일상 경험과 위의 \"이미 아는 것\"만 안다. 앞 컷에서 바뀐 곳은 강조색으로 칠하는 것이 장면의 규칙이다.",
    "",
    "컷마다 하는 검사. 문제로 치는 것은 다음과 같다.",
    ...cutIds.map(bullet),
    `컷 1은 첫 컷이라 ${change}를 보지 않는다. 컷 1의 이 검사들은 빈 목록으로 둔다.`,
    "",
    "장면 전체에 하는 검사. 문제로 치는 것은 다음과 같다.",
    ...sceneIds.map(bullet),
    "",
    "답하는 법",
    "- cuts에 컷마다 항목 하나를 컷 순서대로 쓴다. seen에 그 컷 화면에 보이는 것과 앞 컷에서 바뀐 곳을 먼저 적고 나서 검사한다.",
    "- 검사마다 문제 목록을 낸다. 문제가 없으면 빈 목록이다. 화면에서 직접 가리킬 수 있는 것만 문제로 적는다.",
    "- 문제 항목의 evidence에 판단의 근거로 본 것을, problem에 무엇이 잘못됐는지를, where에 화면의 어디인지를, fix에 고치는 법을 쓴다.",
    "- 장면 검사의 cut에는 문제가 보이는 컷 번호를 쓴다. 컷 하나로 가리킬 수 없으면 null이다.",
    "- 모두 한국어로 쓴다.",
  ].join("\n");
}
