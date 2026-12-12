import { QueryClient } from "@tanstack/react-query";
import { describe, expect, test } from "vitest";
import { invalidateFinancialSummaryQueries } from "../../src/lib/invalidateFinancialSummaryQueries";
import { queryKeys } from "../../src/lib/queryKeys";

describe("invalidateFinancialSummaryQueries", () => {
  test("refreshes the summaries and both ends of a transfer while leaving other funds alone", async () => {
    const queryClient = new QueryClient();
    const affected = [
      queryKeys.overview.detail(2026),
      queryKeys.overview.monthlySummary(2026, "2026-06"),
      queryKeys.fiscalYearComparison.all,
      queryKeys.headerAlerts(2026),
      queryKeys.search("/api/search?year=2026"),
      queryKeys.fund.detail(2),
      queryKeys.fund.detail(3),
      queryKeys.fund.categoryOptions(3),
    ];
    for (const key of affected) queryClient.setQueryData(key, {});
    queryClient.setQueryData(queryKeys.fund.detail(1), { fund: { id: 1 } });

    await invalidateFinancialSummaryQueries(queryClient, 2, 3);

    for (const key of affected) expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(queryKeys.fund.detail(1))?.isInvalidated).toBe(false);
  });
});
