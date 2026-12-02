export type Parser<T> = (value: unknown, at: string) => T;
type Shape = Record<string, Parser<unknown>>;
export type Parsed<S extends Shape> = { [K in keyof S]: ReturnType<S[K]> };

export class ParseError extends Error {}

function fail(at: string, want: string, value: unknown): never {
  const shown = String(JSON.stringify(value)).slice(0, 120);
  throw new ParseError(`${at}: ${want}이 와야 하는데 ${shown}이 왔다`);
}

export const unknown: Parser<unknown> = (value) => value;
export const string: Parser<string> = (value, at) => typeof value === "string" ? value : fail(at, "문자열", value);
export const number: Parser<number> = (value, at) => typeof value === "number" && Number.isFinite(value) ? value : fail(at, "수", value);
export const boolean: Parser<boolean> = (value, at) => typeof value === "boolean" ? value : fail(at, "참거짓", value);

export const array = <T>(item: Parser<T>): Parser<T[]> => (value, at) =>
  Array.isArray(value) ? value.map((x, i) => item(x, `${at}[${i}]`)) : fail(at, "배열", value);

export const record = <T>(item: Parser<T>): Parser<Record<string, T>> => (value, at) =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).map(([key, x]) => [key, item(x, `${at}.${key}`)]))
    : fail(at, "객체", value);

export const nullable =<T>(inner: Parser<T>): Parser<T | null> => (value, at) => value === null ? null : inner(value, at);

export const optional = <T>(inner: Parser<T>): Parser<T | undefined> => (value, at) => value === undefined ? undefined : inner(value, at);

export const object = <S extends Shape>(shape: S): Parser<Parsed<S>> => (value, at) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return fail(at, "객체", value);
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(shape)) out[key] = inner(record[key], `${at}.${key}`);
  return out as Parsed<S>;
};
