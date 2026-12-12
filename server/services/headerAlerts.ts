import { getLatestImportSummary } from "./importReviews";
import type Database from "better-sqlite3";
import { formatTokyoMonthKey, resolveFiscalYear } from "../../src/lib/calendar";
import { buildHeaderAlertCategories, type HeaderAlertsResponse, type PlannedAlertRow } from "../../src/contracts/headerAlerts";
import { buildYearEndRiskSummary, defaultYearEndRiskThresholds, sumOverdueByFund } from "../../src/contracts/yearEndRisk";
import {
  LINKED_ACTUALS_CTE,
  REMAINING_PLANNED_AMOUNT_SQL,
  listAvailableFiscalYears,
  listCategoryAggregateRows,
  listFundAggregateRows,
  toFreeBalance,
} from "./financialAggregates";

type HeaderAlertsOptions = {
  fiscalYear?: number;
  today?: Date;
};

function listOverduePlans(db: Database.Database, fiscalYear: number, currentMonth: string) {
  return db.prepare<PlannedAlertRow>(`
    WITH ${LINKED_ACTUALS_CTE}
    SELECT p.id, p.fund_id AS fundId, f.name AS fundName,
           p.scheduled_month AS month, p.description,
           ${REMAINING_PLANNED_AMOUNT_SQL} AS plannedAmount
    FROM planned_items p
    INNER JOIN funds f ON f.id = p.fund_id
    LEFT JOIN linked_actuals la ON la.planned_item_id = p.id
    WHERE p.status = 'planned' AND f.fiscal_year = ?
      AND p.scheduled_month < ? AND ${REMAINING_PLANNED_AMOUNT_SQL} > 0
  `).all(fiscalYear, currentMonth);
}

export function getHeaderAlertsSnapshot(
  db: Database.Database,
  options: HeaderAlertsOptions = {},
): HeaderAlertsResponse {
  const availableFiscalYears = listAvailableFiscalYears(db);
  const today = options.today ?? new Date();
  const selectedFiscalYear = resolveFiscalYear(availableFiscalYears, options.fiscalYear, today);

  if (selectedFiscalYear === null) {
    return {
      availableFiscalYears,
      selectedFiscalYear,
      primary: [],
      supporting: [],
    };
  }

  const currentMonth = formatTokyoMonthKey(today);
  const overdue = listOverduePlans(db, selectedFiscalYear, currentMonth);
  const funds = listFundAggregateRows(db, { fiscalYear: selectedFiscalYear }).map((row) => ({
    ...row,
    freeBalance: toFreeBalance(row.awarded_amount, row.committed_amount, row.actual_amount),
  }));
  const risk = buildYearEndRiskSummary(funds, sumOverdueByFund(overdue, currentMonth), defaultYearEndRiskThresholds);
  return {
    availableFiscalYears,
    selectedFiscalYear,
    ...buildHeaderAlertCategories(
      selectedFiscalYear,
      listCategoryAggregateRows(db, { fiscalYear: selectedFiscalYear }),
      overdue,
      risk,
      getLatestImportSummary(db),
    ),
  };
}
