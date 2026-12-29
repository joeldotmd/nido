import { afterEach, describe, expect, test } from "bun:test";
import Fastify, { type FastifyInstance } from "fastify";
import { CHANGE_POSITION_HEADER, stampChangePosition } from "./change-position.js";

let app: FastifyInstance;
afterEach(() => app.close());

describe("stampChangePosition", () => {
  test("returns the counter from the start of the read even if it changes before the response", async () => {
    let count = 1;
    app = Fastify();
    stampChangePosition(app, () => `api:${count}`);
    // Simulate a change while the API reads the folder.
    app.get("/v1/nests/:nestId/items", async () => {
      count += 1;
      return { items: [] };
    });
    app.get("/v1/nests/:nestId/transfers", async () => ({ transfers: [] }));

    const url = "/v1/nests/one/items?path=.";
    const stamp = async (path: string) => (await app.inject(path)).headers[CHANGE_POSITION_HEADER];
    expect(await stamp(url)).toBe("api:1");
    expect(await stamp(url)).toBe("api:2");
    // The watcher can miss changes to unfinished transfers, so this route omits the header.
    expect(await stamp("/v1/nests/one/transfers")).toBeUndefined();
  });
});
