import { stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { routeAction } from "./route-actions.js";

// Vite names the files in `assets/` by their content hash, so a new build never reuses a name.
const HASHED_FILE_CACHE = "public, max-age=31536000, immutable";
// `index.html` names the current hashed files, so the browser checks it on every load.
const INDEX_CACHE = "no-cache";

const isUnder = (url: string, folder: string) => {
  const path = url.split("?", 1)[0]!;
  return path === folder || path.startsWith(`${folder}/`);
};

/** The same answer Fastify gives an unknown route, so `/v1` keeps it with a Web app served. */
function sendRouteNotFound(request: FastifyRequest, reply: FastifyReply) {
  return reply.code(404).send({
    message: `Route ${request.method}:${request.url} not found`,
    error: "Not Found",
    statusCode: 404,
  });
}

/**
 * Serves the built Web app in `webAppPath` (`bun run build:web` writes `apps/web/dist`). Any other
 * `GET` outside `/v1` and `/assets` gets `index.html`, so a reload on an item's address opens the
 * app there. A missing file in `/assets` gets a 404, so a tab on an old build sees its hashed file
 * is gone instead of getting HTML for a script. Scripts and styles go as their compressed copies
 * when the build wrote them.
 * The loopback guard runs before these routes too, since it's an `onRequest` hook on the app.
 */
export async function registerWebAppRoutes(
  app: FastifyInstance,
  webAppPath: string,
): Promise<void> {
  const root = resolve(webAppPath);
  const hasBuild = await stat(join(root, "index.html")).then(
    (file) => file.isFile(),
    () => false,
  );
  if (!hasBuild) {
    throw new Error(
      `Unable to serve the Web app: no build in \`${root}\`. Run \`bun run build:web\` first.`,
    );
  }
  await app.register(async (files) => {
    files.addHook("onRoute", (route) => {
      route.config = { ...route.config, ...routeAction("open.web-app").config };
    });
    await files.register(fastifyStatic, {
      root,
      // A folder without a trailing slash (`/assets`) otherwise gets an empty 200 from this version.
      // Redirected to `/assets/`, it gets the 404 below like any other missing file there.
      redirect: true,
      // Serve a .br or .gz copy when the build produced one and the browser accepts it.
      preCompressed: true,
      setHeaders(reply, filePath) {
        const path = relative(root, filePath);
        if (path === "index.html") reply.header("cache-control", INDEX_CACHE);
        else if (path.startsWith(`assets${sep}`)) reply.header("cache-control", HASHED_FILE_CACHE);
      },
    });
    files.setNotFoundHandler((request, reply) => {
      const isPage = request.method === "GET" || request.method === "HEAD";
      if (!isPage || isUnder(request.url, "/v1") || isUnder(request.url, "/assets")) {
        return sendRouteNotFound(request, reply);
      }
      return reply.sendFile("index.html");
    });
  });
}
