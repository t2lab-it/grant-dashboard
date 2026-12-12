import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "./queryKeys";

export async function invalidateFinancialSummaryQueries(queryClient: QueryClient, ...fundIds: number[]) {
  const keys = [queryKeys.summaries, ...Array.from(new Set(fundIds), queryKeys.fund.detail)];
  await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}
