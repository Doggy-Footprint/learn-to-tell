import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findChrome, launch } from "./cdp.ts";

test("CHROME이 없는 파일을 가리키면 CHROME 환경 변수를 말하며 실패한다", () => {
  assert.throws(() => findChrome({ CHROME: join(tmpdir(), "ltt-no-chrome") }), /CHROME 환경 변수/);
});

test("탭을 열어 페이지 안에서 식을 계산하고, 브라우저를 닫으면 기다리던 이벤트가 거절된다", async () => {
  const browser = await launch();
  const tab = await browser.open();
  const answer = await tab.send("Runtime.evaluate", { expression: "6 * 7", returnByValue: true });
  assert.deepEqual(answer, { result: { type: "number", value: 42, description: "42" } });
  const waiting = assert.rejects(tab.next("Page.loadEventFired"), /브라우저를 닫았다/);
  await browser.close();
  await waiting;
  await assert.rejects(tab.send("Runtime.evaluate", { expression: "1" }), /브라우저를 닫았다/);
});
