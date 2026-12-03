import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { Browser, Tab } from "./cdp.ts";
import { array, object, optional, ParseError, string, unknown } from "./parse.ts";
import { decode, largestChange } from "./png.ts";
import { choose, probe, probed, readScene, sceneFacts, settle, type Facts, type Probe } from "./probe.ts";

export type Theme = "light" | "dark";
export const themes: Theme[] = ["light", "dark"];
export const width = 400;
export const motionGap = 700;
// Painting a still cut again can move anti-aliased edges by a level or two of 255 (measured on Linux Chromium: at most 2).
// The smallest change a moving cut made in the same runs was 7, so the line sits between the two.
export const paintNoise = 4;

export type Choice = { label: string; shown: string };
export type View = {
  cut: number;
  theme: Theme;
  errors: string[];
  requests: string[];
  probe: Probe;
  moved: boolean;
  png: Buffer;
  // The stage alone, without title or sentence, in the light theme only. Null when the stage has no height.
  picture: Buffer | null;
  choices: Choice[];
};
export type Observation = { scene: string; facts: Facts; views: View[] };
export type Broken = { scene: string; broken: string };

const evaluated = object({
  result: object({ value: unknown }),
  exceptionDetails: optional(object({ text: string, exception: optional(object({ description: optional(string) })) })),
});
const navigated = object({ errorText: optional(string) });
const captured = object({ data: string });
const requested = object({ request: object({ url: string }) });
const paused = object({ requestId: string });
const thrown = object({ exceptionDetails: object({ text: string, exception: optional(object({ description: optional(string) })) }) });
const logged = object({ type: string, args: array(object({ value: unknown, description: optional(string) })) });

type Evaluated = { ok: true; value: unknown } | { ok: false; error: string };

async function evaluate(tab: Tab, expression: string): Promise<Evaluated> {
  const r = evaluated(await tab.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }), "Runtime.evaluate");
  if (r.exceptionDetails === undefined) return { ok: true, value: r.result.value };
  return { ok: false, error: r.exceptionDetails.exception?.description ?? r.exceptionDetails.text };
}

async function run(tab: Tab, fn: (...args: never[]) => unknown, ...args: (string | number)[]): Promise<unknown> {
  const r = await evaluate(tab, `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(", ")})`);
  if (!r.ok) throw new Error(`장면 안에서 ${fn.name}이 실패했다: ${r.error}`);
  return r.value;
}

async function screenshot(tab: Tab, y: number, height: number): Promise<Buffer> {
  const clip = { x: 0, y, width, height: Math.max(1, height), scale: 1 };
  const shot = captured(await tab.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip }), "Page.captureScreenshot");
  return Buffer.from(shot.data, "base64");
}

function listen(tab: Tab, page: string): { errors: string[]; requests: string[]; blocked: Promise<unknown>[] } {
  const errors: string[] = [], requests: string[] = [], blocked: Promise<unknown>[] = [];
  tab.on("Network.requestWillBeSent", (params) => {
    const url = requested(params, "Network.requestWillBeSent").request.url;
    if (url.split("#")[0] !== page && !url.startsWith("data:")) requests.push(url);
  });
  tab.on("Fetch.requestPaused", (params) => {
    blocked.push(tab.send("Fetch.failRequest", { requestId: paused(params, "Fetch.requestPaused").requestId, errorReason: "BlockedByClient" }));
  });
  tab.on("Runtime.exceptionThrown", (params) => {
    const d = thrown(params, "Runtime.exceptionThrown").exceptionDetails;
    errors.push(d.exception?.description ?? d.text);
  });
  tab.on("Runtime.consoleAPICalled", (params) => {
    const call = logged(params, "Runtime.consoleAPICalled");
    if (call.type === "error" || call.type === "assert") errors.push(call.args.map((a) => a.description ?? String(a.value)).join(" "));
  });
  return { errors, requests, blocked };
}

async function readFacts(tab: Tab): Promise<Facts | string> {
  const r = await evaluate(tab, `(${readScene.toString()})()`);
  if (!r.ok) return `SCENE을 읽지 못했다: ${r.error}`;
  try {
    return sceneFacts(r.value, "SCENE");
  } catch (error) {
    if (error instanceof ParseError) return `SCENE의 모양이 다르다. ${error.message}`;
    throw error;
  }
}

type Visit = { view: View; facts: Facts | string };

async function visit(tab: Tab, page: string, cut: number, theme: Theme): Promise<Visit> {
  const events = listen(tab, page);
  for (const domain of ["Page", "Network", "Runtime"]) await tab.send(`${domain}.enable`);
  await tab.send("Fetch.enable", { patterns: [{ urlPattern: "http*" }, { urlPattern: "ws*" }, { urlPattern: "ftp*" }] });
  await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
  const [sent] = await Promise.all([tab.send("Page.navigate", { url: `${page}#cut-${cut}` }), tab.next("Page.loadEventFired")]);
  const nav = navigated(sent, "Page.navigate");
  if (nav.errorText !== undefined) throw new Error(`${page}를 열지 못했다: ${nav.errorText}`);
  await run(tab, settle);
  const facts = await readFacts(tab);
  const shown = probed(await run(tab, probe), "probe");
  const png = await screenshot(tab, 0, shown.height);
  await sleep(motionGap);
  const again = await screenshot(tab, 0, shown.height);
  const moved = !png.equals(again) && largestChange(decode(png), decode(again)) > paintNoise;
  const picture = theme === "light" && shown.stageHeight > 0 ? await screenshot(tab, shown.stageTop, shown.stageHeight) : null;
  const errors = [...events.errors];
  const choices: Choice[] = [];
  if (theme === "light" && typeof facts !== "string" && facts.guess[cut - 1] === true) {
    for (const [i, label] of shown.buttons.entries()) choices.push({ label, shown: string(await run(tab, choose, cut, i), "choose") });
  }
  await Promise.all(events.blocked);
  return { view: { cut, theme, errors, requests: events.requests, probe: shown, moved, png, picture, choices }, facts };
}

export type Slot = <T>(task: () => Promise<T>) => Promise<T>;

export function slots(size: number): Slot {
  let busy = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (busy >= size) await new Promise<void>((go) => waiting.push(go));
    else busy++;
    try {
      return await task();
    } finally {
      const go = waiting.shift();
      if (go === undefined) busy--;
      else go();
    }
  };
}

export async function observe(browser: Browser, slot: Slot, scene: string): Promise<Observation | Broken> {
  const page = pathToFileURL(resolve(scene)).href;
  const open = (cut: number, theme: Theme): Promise<Visit> => slot(async () => {
    const tab = await browser.open();
    try {
      return await visit(tab, page, cut, theme);
    } finally {
      await tab.close();
    }
  });
  const first = await open(1, "light");
  if (typeof first.facts === "string") return { scene, broken: [first.facts, ...first.view.errors].join(" ") };
  const facts = first.facts;
  if (facts.guess.length === 0) return { scene, broken: "SCENE.cuts가 비었다. 컷을 하나 이상 둔다" };
  const pairs = facts.guess.flatMap((_, i) => themes.map((theme) => ({ cut: i + 1, theme })));
  const rest = await Promise.all(pairs.slice(1).map(({ cut, theme }) => open(cut, theme)));
  return { scene, facts, views: [first, ...rest].map((v) => v.view) };
}
