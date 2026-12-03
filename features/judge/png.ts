import { inflateSync } from "node:zlib";

export type Pixels = { width: number; height: number; channels: number; data: Buffer };

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const channelsByColor = new Map([[0, 1], [2, 3], [4, 2], [6, 4]]);

function predict(filter: number, left: number, up: number, corner: number): number {
  switch (filter) {
    case 0: return 0;
    case 1: return left;
    case 2: return up;
    case 3: return (left + up) >> 1;
    case 4: {
      const p = left + up - corner;
      const toLeft = Math.abs(p - left), toUp = Math.abs(p - up), toCorner = Math.abs(p - corner);
      return toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
    }
    default: throw new Error(`PNG 줄 필터 ${filter}는 없다`);
  }
}

// Reads the 8-bit, non-interlaced PNGs that Page.captureScreenshot returns.
export function decode(png: Buffer): Pixels {
  if (!png.subarray(0, 8).equals(signature)) throw new Error("PNG 서명이 없다");
  let width = 0, height = 0, channels = 0;
  const parts: Buffer[] = [];
  for (let at = 8; at + 8 <= png.length;) {
    const size = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + size);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body.readUInt8(8), color = body.readUInt8(9), interlace = body.readUInt8(12);
      channels = channelsByColor.get(color) ?? 0;
      if (depth !== 8 || channels === 0 || interlace !== 0) {
        throw new Error(`8비트이고 인터레이스가 없는 PNG만 읽는다. 깊이 ${depth}, 색 형식 ${color}, 인터레이스 ${interlace}가 왔다`);
      }
    } else if (type === "IDAT") {
      parts.push(body);
    }
    at += 12 + size;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  if (raw.length !== height * (stride + 1)) throw new Error(`PNG 픽셀 바이트가 ${height * (stride + 1)}개여야 하는데 ${raw.length}개다`);
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1), row = y * stride;
    const filter = raw.readUInt8(start);
    for (let x = 0; x < stride; x++) {
      const left = x < channels ? 0 : data.readUInt8(row + x - channels);
      const up = y === 0 ? 0 : data.readUInt8(row - stride + x);
      const corner = x < channels || y === 0 ? 0 : data.readUInt8(row - stride + x - channels);
      data[row + x] = (raw.readUInt8(start + 1 + x) + predict(filter, left, up, corner)) & 255;
    }
  }
  return { width, height, channels, data };
}

// The largest change of one color channel between two pictures. Pictures of different shapes differ completely.
export function largestChange(a: Pixels, b: Pixels): number {
  if (a.width !== b.width || a.height !== b.height || a.channels !== b.channels) return 255;
  let largest = 0;
  for (let i = 0; i < a.data.length; i++) largest = Math.max(largest, Math.abs(a.data.readUInt8(i) - b.data.readUInt8(i)));
  return largest;
}
