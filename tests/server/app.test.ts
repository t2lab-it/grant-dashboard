import { expect, test, vi } from "vitest";

test("importing the server factory does not open the configured runtime database", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("BUDGET_DB_PATH", process.cwd()); // A directory cannot be opened as a SQLite database.
  try {
    const { buildServer } = await import("../../server/app");
    const app = await buildServer({ dbPath: ":memory:" });
    try {
      const response = await app.inject({ method: "GET", url: "/api/overview" });
      expect(response.json()).toMatchObject({ funds: [], selectedFiscalYear: null });
    } finally {
      await app.close();
    }
  } finally {
    vi.unstubAllEnvs();
  }
});
