import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import Fastify, { type FastifyInstance } from "fastify";
import { acceptByteBodies, withByteBody } from "./byte-body.js";

const size = 5 * 1_048_576;
let app: FastifyInstance;
let url: string;
let use: Parameters<typeof withByteBody>[2];

beforeEach(async () => {
  app = Fastify();
  acceptByteBodies(app);
  app.post("/", (request) => withByteBody(request, size, use));
  app.get("/", async () => "here");
  url = await app.listen({ host: "127.0.0.1", port: 0 });
});

afterEach(() => app.close());

const send = () =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: Buffer.alloc(size),
  });

describe("withByteBody", () => {
  test.each([
    ["before it reads", 0],
    ["part way", 1],
  ])(
    "a use that fails %s still gets its answer out, and the next request too",
    async (_, reads) => {
      use = async ({ bytes }) => {
        if (reads > 0) for await (const chunk of bytes) if (chunk.length > 0) break;
        throw new Error("Not enough disk space.");
      };
      for (let tries = 0; tries < 3; tries += 1) {
        expect((await send()).status).toBe(500);
        expect(await (await fetch(url)).text()).toBe("here");
      }
    },
  );
});
