import { parsePositiveInt } from "../../src/contracts/queryParams";
import type { FastifyInstance } from "fastify";
import { getHeaderAlertsSnapshot } from "../services/headerAlerts";

export function registerHeaderAlertRoutes(app: FastifyInstance, { now }: { now: () => Date }) {
  app.get("/api/header-alerts", (request) => {
    const query = request.query as { year?: unknown };
    return getHeaderAlertsSnapshot(app.db, { fiscalYear: parsePositiveInt(query.year), today: now() });
  });
}
