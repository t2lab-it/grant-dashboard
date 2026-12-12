import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet } from "../../lib/api";
import { invalidateFinancialSummaryQueries } from "../../lib/invalidateFinancialSummaryQueries";
import { queryKeys } from "../../lib/queryKeys";
import type { FundDetailResponse } from "./fundDetailTypes";

export function useFundDetailData(fundId: number) {
  const queryClient = useQueryClient();
  const hasValidFundId = Number.isInteger(fundId) && fundId > 0;
  const query = useQuery({
    queryKey: queryKeys.fund.detail(fundId),
    queryFn: () => apiGet<FundDetailResponse>(`/api/funds/${fundId}`),
    enabled: hasValidFundId,
  });

  function refreshFundDetail(destinationFundId = fundId) {
    return invalidateFinancialSummaryQueries(queryClient, fundId, destinationFundId);
  }

  async function clearDeletedFund() {
    await invalidateFinancialSummaryQueries(queryClient);
    queryClient.removeQueries({ queryKey: queryKeys.fund.detail(fundId) });
  }

  return {
    ...query,
    clearDeletedFund,
    refreshFundDetail,
  };
}
