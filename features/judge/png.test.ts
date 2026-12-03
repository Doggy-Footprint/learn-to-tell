import assert from "node:assert/strict";
import { test } from "node:test";
import { launch } from "./cdp.ts";
import { array, number, object, string } from "./parse.ts";
import { decode, largestChange, type Pixels } from "./png.ts";

// Text, a gradient and round corners make the screenshot encoder use several row filters, as on real cuts.
const page = `document.body.innerHTML = '<div style="margin:8px;padding:8px;border:1px solid #888;border-radius:8px;'
  + 'background:linear-gradient(90deg,#123,#fa4);font:16px sans-serif">상자 9개 → 표 한 줄</div>'`;
// Chrome reads the PNG back through a canvas, which is the decoding the screenshot must match.
const readBack = (png: string): string => `new Promise((done) => {
  const image = new Image();
  image.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    done(Array.from(context.getImageData(0, 0, image.width, image.height).data));
  };
  image.src = "data:image/png;base64,${png}";
})`;

const shot = object({ data: string });
const pixels = object({ result: object({ value: array(number) }) });

test("Chrome 스크린샷 PNG를 Chrome이 canvas로 읽은 픽셀과 같게 읽는다", async () => {
  const browser = await launch();
  try {
    const tab = await browser.open();
    await tab.send("Runtime.evaluate", { expression: page });
    const png = shot(await tab.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: 120, height: 60, scale: 1 } }), "captureScreenshot").data;
    const rgba = pixels(await tab.send("Runtime.evaluate", { expression: readBack(png), awaitPromise: true, returnByValue: true }), "readBack").result.value;
    const read = decode(Buffer.from(png, "base64"));
    assert.deepEqual([read.width, read.height], [120, 60]);
    const rgb = rgba.filter((_, i) => read.channels === 4 || i % 4 !== 3);
    assert.deepEqual(Array.from(read.data), rgb);
  } finally {
    await browser.close();
  }
});

test("가장 큰 변화는 한 색 채널이 바뀐 크기이고, 모양이 다르면 전부 바뀐 것이다", () => {
  const picture = (values: number[], width = 2): Pixels => ({ width, height: 1, channels: 3, data: Buffer.from(values) });
  const base = picture([10, 20, 30, 40, 50, 60]);
  assert.equal(largestChange(base, picture([10, 20, 30, 40, 50, 60])), 0);
  assert.equal(largestChange(base, picture([12, 19, 30, 40, 50, 60])), 2);
  assert.equal(largestChange(base, picture([10, 20, 30, 40, 50, 160])), 100);
  assert.equal(largestChange(base, picture([10, 20, 30], 1)), 255);
});

test("PNG가 아니면 읽지 않는다", () => {
  assert.throws(() => decode(Buffer.from("not a png")), /PNG 서명/);
});
