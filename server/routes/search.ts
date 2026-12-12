import type { FastifyInstance } from "fastify";
import { parseSearchQuery } from "../../src/contracts/search";
import { getCrossFundSearchSnapshot } from "../services/crossFundSearch";

export function registerSearchRoutes(app: FastifyInstance, { now }: { now: () => Date }) {
  app.get("/api/search", (request) => {
    const query = request.query as Record<string, unknown>;
    return getCrossFundSearchSnapshot(app.db, {
      ...parseSearchQuery((key) => query[key]),
      today: now(),
    });
  });
}
