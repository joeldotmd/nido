import { describe, expect, test } from "bun:test";
import { parseApiArgs } from "./api-args.js";

describe("parseApiArgs", () => {
  test("uses --port, else NIDO_API_PORT, else 3001", () => {
    expect(parseApiArgs([], {})).toEqual({ port: 3001 });
    expect(parseApiArgs([], { NIDO_API_PORT: "4000" })).toEqual({ port: 4000 });
    expect(parseApiArgs(["--port", "6436"], { NIDO_API_PORT: "4000" })).toEqual({ port: 6436 });
    expect(parseApiArgs(["--port=6436"], {})).toEqual({ port: 6436 });
  });

  test("reads the Web app's folder from --web-app", () => {
    expect(parseApiArgs(["--web-app", "apps/web/dist", "--port", "6436"], {})).toEqual({
      port: 6436,
      webAppPath: "apps/web/dist",
    });
  });

  test("fails on a bad port, whichever way it came", () => {
    for (const port of ["0", "65536", "-1", "1.5", "abc", ""]) {
      expect(() => parseApiArgs([`--port=${port}`], {})).toThrow(
        "--port must be an integer between 1 and 65535",
      );
      expect(() => parseApiArgs([], { NIDO_API_PORT: port })).toThrow(
        "NIDO_API_PORT must be an integer between 1 and 65535",
      );
    }
  });

  test("fails on a missing value or an unknown option", () => {
    expect(() => parseApiArgs(["--port"], {})).toThrow();
    expect(() => parseApiArgs(["--web-app"], {})).toThrow();
    expect(() => parseApiArgs(["--host", "0.0.0.0"], {})).toThrow();
    expect(() => parseApiArgs(["dist"], {})).toThrow();
  });
});
