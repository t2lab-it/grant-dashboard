import type Database from "better-sqlite3";
import { CROSS_AGGREGATE_CATEGORY_CODES } from "../../src/contracts/crossAggregateCategory";
import type { FiscalYearComparisonResponse, FiscalYearState } from "../../src/contracts/fiscalYearComparison";
import { normalizeFiscalYearMovements } from "../../src/contracts/monthlySummary";
import { inferJapaneseFiscalYear } from "../../src/lib/calendar";
import { groupRowsBy, listFundAggregateRows, listMonthlyMovements, sumFundAmounts } from "./financialAggregates";

function getFiscalYearState(fiscalYear: number, currentFiscalYear: number): FiscalYearState {
  if (fiscalYear < currentFiscalYear) return "past";
  if (fiscalYear > currentFiscalYear) return "future";
  return "current";
}

export function getFiscalYearComparisonSnapshot(
  db: Database.Database,
  options: { today?: Date } = {},
): FiscalYearComparisonResponse {
  const currentFiscalYear = inferJapaneseFiscalYear(options.today ?? new Date());
  const fundsByYear = groupRowsBy(listFundAggregateRows(db), (row) => row.fiscal_year);
  const movementsByYear = groupRowsBy(listMonthlyMovements(db), (row) => row.fiscalYear);

  return {
    currentFiscalYear,
    fiscalYears: [...fundsByYear.keys()].sort((a, b) => b - a).map((fiscalYear) => {
      const funds = fundsByYear.get(fiscalYear) ?? [];
      const movements = movementsByYear.get(fiscalYear) ?? [];
      const byCategory = groupRowsBy(movements, (row) => row.crossAggregateCategory);
      return {
        fiscalYear,
        state: getFiscalYearState(fiscalYear, currentFiscalYear),
        totals: sumFundAmounts(funds),
        funds: funds.map((fund) => ({
          id: fund.id,
          name: fund.name,
          awardedAmount: fund.awarded_amount,
          displayOrder: fund.display_order,
        })),
        crossAggregateCategories: CROSS_AGGREGATE_CATEGORY_CODES.map((crossAggregateCategory) => {
          const rows = byCategory.get(crossAggregateCategory) ?? [];
          return {
            crossAggregateCategory,
            plannedAmount: rows.reduce((sum, row) => sum + row.plannedAmount, 0),
            actualAmount: rows.reduce((sum, row) => sum + row.actualAmount, 0),
          };
        }),
        monthlyStatus: normalizeFiscalYearMovements(fiscalYear, movements).map((row) => ({
          month: row.month, committed: row.plannedAmount, actual: row.actualAmount,
        })),
      };
    }),
  };
}
