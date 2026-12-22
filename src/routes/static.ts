import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";

const FOLDER = join(import.meta.dirname, "..", "..", "public");
const ONE_YEAR = "public, max-age=31536000, immutable";

/** Every file that is served. The vendored ones have their version in the name, so they never change. */
const FILES = [
  { name: "pico-2.1.1.min.css", type: "text/css; charset=utf-8", cache: ONE_YEAR },
  { name: "htmx-2.0.11.min.js", type: "text/javascript; charset=utf-8", cache: ONE_YEAR },
  { name: "app.css", type: "text/css; charset=utf-8", cache: "no-cache" },
  { name: "pico-app.css", type: "text/css; charset=utf-8", cache: "no-cache" },
  { name: "logo.svg", type: "image/svg+xml", cache: "no-cache" },
];

export function staticRoutes(app: FastifyInstance): void {
  for (const { name, type, cache } of FILES) {
    const content = readFileSync(join(FOLDER, name));
    app.get(`/public/${name}`, { config: { access: "public" } }, (_request, reply) =>
      reply.type(type).header("cache-control", cache).send(content),
    );
  }
}
