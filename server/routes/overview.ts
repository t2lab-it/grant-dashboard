import type { FastifyInstance } from "fastify";
import { parseMonthlySummaryQuery, parsePositiveInt } from "../../src/contracts/queryParams";
import { getMonthlySummarySnapshot, getOverviewSnapshot } from "../services/dashboard";
import { sendApiError } from "./routeHelpers";

export function registerOverviewRoutes(app: FastifyInstance, { now }: { now: () => Date }) {
  app.get("/api/overview/monthly-summary", (request, reply) => {
    const query = request.query as { month?: unknown; year?: unknown };
    const parsed = parseMonthlySummaryQuery(query.year, query.month);
    if ("error" in parsed) {
      sendApiError(reply, 400, parsed.error);
      return;
    }
    return getMonthlySummarySnapshot(app.db, parsed);
  });

  app.get("/api/overview", (request) => {
    const query = request.query as { year?: unknown };
    return getOverviewSnapshot(app.db, { fiscalYear: parsePositiveInt(query.year), today: now() });
  });
}
