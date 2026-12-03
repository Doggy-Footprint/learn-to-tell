import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { number, object, optional, string, unknown } from "./parse.ts";

export type Tab = {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(event: string, handler: (params: unknown) => void): void;
  next(event: string): Promise<unknown>;
  close(): Promise<void>;
};
export type Browser = { open(): Promise<Tab>; close(): Promise<void> };

const missing = "CHROME 환경 변수에 Chrome 실행 파일 경로를 넣는다";
const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const pathNames = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"];

export function findChrome(env: NodeJS.ProcessEnv = process.env): string {
  const chosen = env["CHROME"];
  if (chosen !== undefined && chosen !== "") {
    if (!existsSync(chosen)) throw new Error(`CHROME=${chosen}에 파일이 없다. ${missing}`);
    return chosen;
  }
  if (process.platform === "darwin" && existsSync(macChrome)) return macChrome;
  for (const dir of (env["PATH"] ?? "").split(delimiter).filter((d) => d !== "")) {
    const found = pathNames.map((name) => join(dir, name)).find((path) => existsSync(path));
    if (found !== undefined) return found;
  }
  throw new Error(`Chrome을 찾지 못했다. ${missing}`);
}

const flags = [
  "--headless=new",
  "--remote-debugging-port=0",
  "--no-first-run",
  "--no-default-browser-check",
  "--hide-scrollbars",
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

const message = object({
  id: optional(number),
  method: optional(string),
  params: unknown,
  sessionId: optional(string),
  result: unknown,
  error: optional(object({ message: string })),
});
const created = object({ targetId: string });
const attached = object({ sessionId: string });

type Pending = { method: string; resolve: (result: unknown) => void; reject: (error: Error) => void };

async function readEndpoint(profile: string, exited: Promise<string>): Promise<string> {
  let gone: string | undefined;
  void exited.then((why) => { gone = why; });
  const file = join(profile, "DevToolsActivePort");
  for (let waited = 0; waited < 20_000; waited += 50) {
    if (gone !== undefined) throw new Error(`Chrome이 시작하자마자 꺼졌다: ${gone}`);
    const [port = "", path = ""] = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
    if (port !== "" && path !== "") return `ws://127.0.0.1:${port}${path}`;
    await sleep(50);
  }
  throw new Error(`Chrome이 20초 안에 DevToolsActivePort를 쓰지 않았다. ${missing}`);
}

function connect(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error(`CDP에 연결하지 못했다: ${url}`));
  });
}

// Chrome hands its --user-data-dir flag to every helper process, so the flag finds the helpers of one launch.
function helpers(profile: string): number[] {
  const flag = `--user-data-dir=${profile}`;
  return execFileSync("ps", ["-A", "-o", "pid=,args="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.trim().split(/\s+/).includes(flag))
    .map((line) => Number.parseInt(line, 10));
}

function kill(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
  }
}

export async function launch(): Promise<Browser> {
  const chrome = findChrome();
  const profile = mkdtempSync(join(tmpdir(), "ltt-judge-"));
  const child = spawn(chrome, [...flags, `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-2000); });
  const exited = new Promise<string>((resolve) => {
    child.once("exit", (code, signal) => resolve(`종료 코드 ${code ?? signal}. ${stderr}`));
    child.once("error", (error) => resolve(`${chrome}: ${error.message}. ${missing}`));
  });
  const stop = async (): Promise<void> => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    const killed = await Promise.race([exited.then(() => true), sleep(5000, false, { ref: false })]);
    if (!killed) child.kill("SIGKILL");
    await exited;
    // Helpers such as the network service can outlive the browser and write into the profile while it is being removed.
    for (let waited = 0; ; waited += 50) {
      const left = helpers(profile);
      if (left.length === 0) break;
      if (waited >= 5000) throw new Error(`Chrome 도우미 프로세스 ${left.join(", ")}가 5초 안에 끝나지 않았다`);
      left.forEach(kill);
      await sleep(50);
    }
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  const ws = await readEndpoint(profile, exited).then(connect).catch(async (error: unknown) => {
    await stop();
    throw error;
  });

  let nextId = 1;
  let broken: Error | undefined;
  const pending = new Map<number, Pending>();
  const sessions = new Map<string, (method: string, params: unknown) => void>();
  const breakAll = (error: Error): void => {
    broken = error;
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  };
  ws.onclose = () => breakAll(new Error("CDP 연결이 끊겼다"));
  ws.onmessage = (event) => {
    const data: unknown = JSON.parse(String(event.data));
    const msg = message(data, "CDP 메시지");
    if (msg.id !== undefined) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (p === undefined) return;
      if (msg.error === undefined) p.resolve(msg.result);
      else p.reject(new Error(`${p.method}: ${msg.error.message}`));
    } else if (msg.method !== undefined && msg.sessionId !== undefined) {
      sessions.get(msg.sessionId)?.(msg.method, msg.params);
    }
  };

  // Commands and awaited events share one pending table, so a closed connection rejects both.
  const track = (label: string, start: (id: number, settle: (result: unknown) => void) => void): Promise<unknown> => {
    if (broken !== undefined) return Promise.reject(broken);
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${label}: 30초 안에 답이 없다`));
      }, 30_000);
      const settle = (result: unknown): void => {
        clearTimeout(timer);
        pending.delete(id);
        resolve(result);
      };
      pending.set(id, { method: label, resolve: settle, reject: (error) => { clearTimeout(timer); reject(error); } });
      start(id, settle);
    });
  };
  const send = (method: string, params: Record<string, unknown>, sessionId?: string): Promise<unknown> =>
    track(method, (id) => ws.send(JSON.stringify(sessionId === undefined ? { id, method, params } : { id, method, params, sessionId })));

  return {
    async open() {
      const { targetId } = created(await send("Target.createTarget", { url: "about:blank", newWindow: true }), "Target.createTarget");
      const { sessionId } = attached(await send("Target.attachToTarget", { targetId, flatten: true }), "Target.attachToTarget");
      const handlers = new Map<string, (params: unknown) => void>();
      const waiters = new Map<string, (params: unknown) => void>();
      sessions.set(sessionId, (method, params) => {
        handlers.get(method)?.(params);
        waiters.get(method)?.(params);
        waiters.delete(method);
      });
      return {
        send: (method, params = {}) => send(method, params, sessionId),
        on: (event, handler) => { handlers.set(event, handler); },
        next: (event) => track(event, (_, settle) => waiters.set(event, settle)),
        close: async () => {
          sessions.delete(sessionId);
          await send("Target.closeTarget", { targetId });
        },
      };
    },
    async close() {
      ws.onclose = null;
      breakAll(new Error("브라우저를 닫았다"));
      ws.close();
      await stop();
    },
  };
}
