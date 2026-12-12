import { buildFundCategories, sumCrossAggregateCategories } from "../../src/contracts/crossAggregateCategory";
import type Database from "better-sqlite3";
import { getLatestImportSummary } from "./importReviews";
import {
  groupRowsBy,
  LINKED_ACTUALS_CTE,
  listAvailableFiscalYears,
  listCategoryAggregateRows,
  listFundAggregateRows,
  listFundRemainingPlannedItemRows,
  listMonthlyMovements,
  REMAINING_PLANNED_AMOUNT_SQL,
  sumFundAmounts,
  toFreeBalance,
} from "./financialAggregates";
import { isDemoTutorialEligible } from "./demoMetadata";
import { listAssignedClassifications } from "./classifications";
import {
  buildFundMonthlyStatus,
  buildMonthlySummaryAmounts,
  buildOverviewMonthlyStatus,
  type MonthlySummaryResponse,
} from "../../src/contracts/monthlySummary";
import { buildYearEndRiskSummary, defaultYearEndRiskThresholds, sumOverdueByFund } from "../../src/contracts/yearEndRisk";
import { formatTokyoMonthKey, resolveFiscalYear } from "../../src/lib/calendar";

type FundRow = {
  id: number;
  name: string;
  fiscalYear: number;
  awarded_amount: number;
  notes: string;
};

type FundActualEntryRow = {
  id: number;
  actualDate: string;
  categoryId: number;
  categoryCode: string;
  categoryName: string;
  description: string;
  amount: number;
  notes: string;
};

type FundPlannedItemHistoryRow = {
  id: number;
  plannedDate: string;
  scheduledMonth: string;
  categoryId: number;
  categoryCode: string;
  categoryName: string;
  description: string;
  amount: number;
  remainingAmount: number;
  status: "completed" | "cancelled";
  notes: string;
};

type OverviewSnapshotOptions = {
  fiscalYear?: number;
  today?: Date;
};

export function getOverviewSnapshot(db: Database.Database, options: OverviewSnapshotOptions = {}) {
  const today = options.today ?? new Date();
  const availableFiscalYears = listAvailableFiscalYears(db);
  const selectedFiscalYear = resolveFiscalYear(availableFiscalYears, options.fiscalYear, today);
  const scope = selectedFiscalYear === null ? null : { fiscalYear: selectedFiscalYear };
  const aggregateRows = scope ? listFundAggregateRows(db, scope) : [];
  const categories = scope ? listCategoryAggregateRows(db, scope) : [];
  const movements = scope ? listMonthlyMovements(db, scope) : [];
  const totals = sumFundAmounts(aggregateRows);
  const categoriesByFund = groupRowsBy(categories, (row) => row.fundId);
  const projectTags = listAssignedClassifications(db, "fund", aggregateRows.map((row) => row.id), "project");
  const funds = aggregateRows.map((row) => ({
    id: row.id,
    fund_code: row.fund_code,
    fiscal_year: row.fiscal_year,
    name: row.name,
    awarded_amount: row.awarded_amount,
    committed_amount: row.committed_amount,
    actual_amount: row.actual_amount,
    crossAggregateCategories: sumCrossAggregateCategories(categoriesByFund.get(row.id) ?? []),
    freeBalance: toFreeBalance(row.awarded_amount, row.committed_amount, row.actual_amount),
    projectTags: projectTags.get(row.id) ?? [],
  }));

  return {
    availableFiscalYears,
    selectedFiscalYear,
    totals: {
      ...totals,
      freeBalance: toFreeBalance(totals.assets, totals.committed, totals.actual),
    },
    linkedActualAmount: aggregateRows.reduce((sum, row) => sum + row.linkedActualAmount, 0),
    pendingPlannedCount: aggregateRows.reduce((sum, row) => sum + row.pendingPlannedCount, 0),
    crossAggregateCategories: sumCrossAggregateCategories(categories),
    yearEndRisk: buildYearEndRiskSummary(
      funds,
      sumOverdueByFund(movements, formatTokyoMonthKey(today)),
      defaultYearEndRiskThresholds,
    ),
    monthlyStatus: scope ? buildOverviewMonthlyStatus(totals.assets, scope.fiscalYear, movements) : [],
    latestImport: getLatestImportSummary(db),
    tutorial: { eligibleDemoData: isDemoTutorialEligible(db) },
    funds,
  };
}

export function getMonthlySummarySnapshot(
  db: Database.Database,
  { fiscalYear, month }: { fiscalYear: number; month: string },
): MonthlySummaryResponse {
  const funds = listFundAggregateRows(db, { fiscalYear });
  const categories = sumCrossAggregateCategories(listCategoryAggregateRows(db, { fiscalYear }));
  const movements = listMonthlyMovements(db, { fiscalYear });
  const byFund = groupRowsBy(movements, (row) => row.fundId);
  const byCategory = groupRowsBy(movements, (row) => row.crossAggregateCategory);
  const totalBudget = funds.reduce((sum, fund) => sum + fund.awarded_amount, 0);

  return {
    fiscalYear,
    month,
    calculationBasis: "current_data",
    summary: buildMonthlySummaryAmounts(totalBudget, fiscalYear, month, movements),
    funds: funds.map((fund) => ({
      fundId: fund.id,
      fundName: fund.name,
      ...buildMonthlySummaryAmounts(fund.awarded_amount, fiscalYear, month, byFund.get(fund.id) ?? []),
    })),
    crossAggregateCategories: categories.map(({ crossAggregateCategory, budgetAmount }) => ({
      crossAggregateCategory,
      ...buildMonthlySummaryAmounts(budgetAmount ?? 0, fiscalYear, month, byCategory.get(crossAggregateCategory) ?? []),
    })),
  };
}

export function getFundSnapshot(db: Database.Database, fundId: number) {
  const fund = db
    .prepare(
      `
      SELECT id, name, fiscal_year AS fiscalYear, awarded_amount, notes
      FROM funds
      WHERE id = ?
      `,
    )
    .get(fundId) as FundRow | undefined;

  const categoryRows = listCategoryAggregateRows(db, { fundId });
  const monthlyStatus = buildFundMonthlyStatus(listMonthlyMovements(db, { fundId }));

  const actualEntries = db
    .prepare(
      `
      SELECT
        ae.id,
        ae.actual_date AS actualDate,
        ae.category_id AS categoryId,
        c.category_code AS categoryCode,
        c.name AS categoryName,
        ae.description,
        ae.amount,
        ae.notes
      FROM actual_entries ae
      INNER JOIN categories c ON c.id = ae.category_id
      WHERE ae.fund_id = ?
      ORDER BY ae.actual_date DESC, ae.id DESC
      `,
    )
    .all(fundId) as FundActualEntryRow[];

  const plannedItemRows = listFundRemainingPlannedItemRows(db, fundId);
  const plannedItemHistoryRows = db
    .prepare(
      `
      WITH ${LINKED_ACTUALS_CTE}
      SELECT
        p.id,
        p.planned_date AS plannedDate,
        p.scheduled_month AS scheduledMonth,
        p.category_id AS categoryId,
        c.category_code AS categoryCode,
        c.name AS categoryName,
        p.description,
        p.amount,
        CASE
          WHEN p.status = 'completed' THEN ${REMAINING_PLANNED_AMOUNT_SQL}
          ELSE 0
        END AS remainingAmount,
        p.status,
        p.notes
      FROM planned_items p
      INNER JOIN categories c ON c.id = p.category_id
      LEFT JOIN linked_actuals la ON la.planned_item_id = p.id
      WHERE p.fund_id = ? AND p.status IN ('cancelled', 'completed')
      ORDER BY p.scheduled_month DESC, c.display_order, c.id, p.id DESC
      `,
    )
    .all(fundId) as FundPlannedItemHistoryRow[];

  const plannedLabels = listAssignedClassifications(
    db, "planned_item", [...plannedItemRows, ...plannedItemHistoryRows].map((row) => row.id), "auxiliary",
  );
  const actualLabels = listAssignedClassifications(db, "actual_entry", actualEntries.map((row) => row.id), "auxiliary");
  const fundClassifications = fund ? listAssignedClassifications(db, "fund", [fundId]).get(fundId) ?? [] : [];

  return {
    fund: fund && {
      ...fund,
      projectTags: fundClassifications.filter((tag) => tag.kind === "project"),
      auxiliaryLabels: fundClassifications.filter((tag) => tag.kind === "auxiliary"),
    },
    ...buildFundCategories(categoryRows),
    monthlyStatus,
    actualEntries: actualEntries.map((row) => ({ ...row, auxiliaryLabels: actualLabels.get(row.id) ?? [] })),
    plannedItems: plannedItemRows.map((row) => ({ ...row, auxiliaryLabels: plannedLabels.get(row.id) ?? [] })),
    plannedItemHistory: plannedItemHistoryRows.map((row) => ({ ...row, auxiliaryLabels: plannedLabels.get(row.id) ?? [] })),
  };
}
