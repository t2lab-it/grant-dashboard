import { buildSearchResults, type SearchOptions, type SearchResponse, type SearchRow } from "../contracts/search";
import { cloneStaticDemoSeedState, type StaticDemoState } from "./staticDemoData";
import { buildFundCategories, CROSS_AGGREGATE_CATEGORY_CODES, sumCrossAggregateCategories } from "../contracts/crossAggregateCategory";
import type { FiscalYearComparisonResponse } from "../contracts/fiscalYearComparison";
import { buildFundMonthlyStatus, buildMonthlySummaryAmounts, type MonthlySummaryResponse } from "../contracts/monthlySummary";
import { buildHeaderAlertCategories } from "../contracts/headerAlerts";
import { buildYearEndRiskSummary, defaultYearEndRiskThresholds, sumOverdueByFund } from "../contracts/yearEndRisk";
import { formatTokyoMonthKey, inferJapaneseFiscalYear, resolveFiscalYear } from "../lib/calendar";
import { readStaticDemoState } from "./staticDemoState";
import {
  assignedStaticTags,
  auxiliaryLabelsForSearchResult,
  getFundActualAmount,
  getFundCommittedAmount,
  getOverviewMonthlyStatus,
  getRemainingPlannedAmount,
  getStaticFundCategories,
  getStaticMonthlyMovements,
  listAvailableFiscalYears,
  listStaticClassifications,
  requireCategoryForFund,
  requireFund,
  sortCategories,
  sortFunds,
  toFreeBalance,
} from "./staticDemoDomain";

const DEMO_IMPORTED_AT = "2026-04-23T00:00:00.000Z";
const DEMO_WORKBOOK_FILENAME = "demo-budget.xlsx";

export function getStaticFiscalYearComparisonSnapshot(): FiscalYearComparisonResponse {
  const state = readStaticDemoState();
  const currentFiscalYear = inferJapaneseFiscalYear(new Date());

  return {
    currentFiscalYear,
    fiscalYears: listAvailableFiscalYears(state).sort((a, b) => b - a).map((fiscalYear) => {
      const funds = state.funds.filter((fund) => fund.fiscal_year === fiscalYear);
      const totals = funds.reduce(
        (sum, fund) => ({
          assets: sum.assets + fund.awarded_amount,
          committed: sum.committed + getFundCommittedAmount(state, fund.id),
          actual: sum.actual + getFundActualAmount(state, fund.id),
        }),
        { assets: 0, committed: 0, actual: 0 },
      );
      const categories = new Map(
        sumCrossAggregateCategories(funds.flatMap((fund) => getStaticFundCategories(state, fund.id))).map((row) => [
          row.crossAggregateCategory,
          row,
        ]),
      );

      return {
        fiscalYear,
        state: fiscalYear < currentFiscalYear
          ? "past" as const
          : fiscalYear > currentFiscalYear
            ? "future" as const
            : "current" as const,
        totals,
        funds: sortFunds(funds).map((fund) => ({
          id: fund.id,
          name: fund.name,
          awardedAmount: fund.awarded_amount,
          displayOrder: fund.display_order,
        })),
        crossAggregateCategories: CROSS_AGGREGATE_CATEGORY_CODES.map((crossAggregateCategory) => {
          const category = categories.get(crossAggregateCategory);
          return {
            crossAggregateCategory,
            plannedAmount: category?.plannedAmount ?? 0,
            actualAmount: category?.actualAmount ?? 0,
          };
        }),
        monthlyStatus: getOverviewMonthlyStatus(state, totals.assets, fiscalYear).map((row) => ({
          month: row.month,
          committed: row.committed,
          actual: row.actual,
        })),
      };
    }),
  };
}

function getStaticOverduePlans(state: StaticDemoState, fiscalYear: number, currentMonth: string) {
  const funds = new Map(state.funds.filter((fund) => fund.fiscal_year === fiscalYear).map((fund) => [fund.id, fund]));
  return state.planned_items.flatMap((item) => {
    const fund = funds.get(item.fund_id);
    if (!fund || item.status !== "planned" || item.scheduled_month >= currentMonth) return [];
    const plannedAmount = getRemainingPlannedAmount(state, item);
    if (plannedAmount <= 0) return [];
    return [{
      id: item.id,
      fundId: fund.id,
      fundName: fund.name,
      month: item.scheduled_month,
      description: item.description,
      plannedAmount,
    }];
  });
}

export function getStaticOverviewSnapshot(requestedFiscalYear?: number) {
  const state = readStaticDemoState();
  const currentMonth = formatTokyoMonthKey(new Date());
  const availableFiscalYears = listAvailableFiscalYears(state);
  const selectedFiscalYear = resolveFiscalYear(availableFiscalYears, requestedFiscalYear);
  const scopedFunds = selectedFiscalYear === null
    ? []
    : state.funds.filter((fund) => fund.fiscal_year === selectedFiscalYear);
  const categoriesByFund = new Map(scopedFunds.map((fund) => [fund.id, getStaticFundCategories(state, fund.id)]));
  const funds = sortFunds(scopedFunds).map((fund) => {
    const committed_amount = getFundCommittedAmount(state, fund.id);
    const actual_amount = getFundActualAmount(state, fund.id);
    return {
      id: fund.id,
      fund_code: fund.fund_code,
      fiscal_year: fund.fiscal_year,
      name: fund.name,
      awarded_amount: fund.awarded_amount,
      committed_amount,
      actual_amount,
      freeBalance: toFreeBalance(fund.awarded_amount, committed_amount, actual_amount),
      crossAggregateCategories: sumCrossAggregateCategories(categoriesByFund.get(fund.id) ?? []),
      projectTags: assignedStaticTags(state, "fund", fund.id).filter((tag) => tag.kind === "project"),
    };
  });
  const totals = {
    assets: funds.reduce((sum, fund) => sum + fund.awarded_amount, 0),
    committed: funds.reduce((sum, fund) => sum + fund.committed_amount, 0),
    actual: funds.reduce((sum, fund) => sum + fund.actual_amount, 0),
  };

  return {
    availableFiscalYears,
    selectedFiscalYear,
    totals: {
      ...totals,
      freeBalance: toFreeBalance(totals.assets, totals.committed, totals.actual),
    },
    linkedActualAmount: state.actual_entries
      .filter((entry) => {
        const fund = state.funds.find((row) => row.id === entry.fund_id);
        return entry.planned_item_id !== null && fund?.fiscal_year === selectedFiscalYear;
      })
      .reduce((sum, entry) => sum + entry.amount, 0),
    pendingPlannedCount: state.planned_items.filter((item) => {
      const fund = state.funds.find((row) => row.id === item.fund_id);
      return item.status === "planned" && fund?.fiscal_year === selectedFiscalYear;
    }).length,
    crossAggregateCategories: sumCrossAggregateCategories([...categoriesByFund.values()].flat()),
    yearEndRisk: buildYearEndRiskSummary(
      funds,
      selectedFiscalYear === null
        ? new Map()
        : sumOverdueByFund(getStaticOverduePlans(state, selectedFiscalYear, currentMonth), currentMonth),
      defaultYearEndRiskThresholds,
    ),
    monthlyStatus: selectedFiscalYear === null ? [] : getOverviewMonthlyStatus(state, totals.assets, selectedFiscalYear),
    latestImport: {
      id: 1,
      source_filename: DEMO_WORKBOOK_FILENAME,
      imported_at: DEMO_IMPORTED_AT,
      warning_count: 0,
      reconciliation_ok: true,
    },
    tutorial: {
      eligibleDemoData: true,
    },
    funds,
  };
}

export function getStaticMonthlySummarySnapshot(fiscalYear: number, month: string): MonthlySummaryResponse {
  const state = readStaticDemoState();
  const scopedFunds = sortFunds(state.funds.filter((fund) => fund.fiscal_year === fiscalYear));
  const scopedFundIds = new Set(scopedFunds.map((fund) => fund.id));
  const totalBudgetAmount = scopedFunds.reduce((sum, fund) => sum + fund.awarded_amount, 0);
  const crossAggregateCategories = sumCrossAggregateCategories(
    scopedFunds.flatMap((fund) => getStaticFundCategories(state, fund.id)),
  );

  return {
    fiscalYear,
    month,
    calculationBasis: "current_data",
    summary: buildMonthlySummaryAmounts(
      totalBudgetAmount,
      fiscalYear,
      month,
      getStaticMonthlyMovements(state, scopedFundIds),
    ),
    funds: scopedFunds.map((fund) => ({
      fundId: fund.id,
      fundName: fund.name,
      ...buildMonthlySummaryAmounts(
        fund.awarded_amount,
        fiscalYear,
        month,
        getStaticMonthlyMovements(state, new Set([fund.id])),
      ),
    })),
    crossAggregateCategories: crossAggregateCategories.map((category) => ({
      crossAggregateCategory: category.crossAggregateCategory,
      ...buildMonthlySummaryAmounts(
        category.budgetAmount ?? 0,
        fiscalYear,
        month,
        getStaticMonthlyMovements(
          state,
          scopedFundIds,
          category.crossAggregateCategory,
        ),
      ),
    })),
  };
}

export function getStaticSearchSnapshot(options: SearchOptions = {}): SearchResponse {
  const state = readStaticDemoState();
  const availableFiscalYears = listAvailableFiscalYears(state);
  const selectedFiscalYear = resolveFiscalYear(availableFiscalYears, options.fiscalYear, options.today);

  if (selectedFiscalYear === null) {
    return {
      availableFiscalYears,
      selectedFiscalYear,
      filters: { funds: [], categories: [], auxiliaryLabels: [] },
      ...buildSearchResults([], selectedFiscalYear, options),
    };
  }

  const scopedFunds = sortFunds(state.funds.filter((fund) => fund.fiscal_year === selectedFiscalYear));
  const scopedFundIds = new Set(scopedFunds.map((fund) => fund.id));
  const scopedCategories = scopedFunds.flatMap((fund) =>
    sortCategories(state.categories.filter((category) => category.fund_id === fund.id)),
  );
  const results: SearchRow[] = [
    ...state.planned_items
      .filter((item) => scopedFundIds.has(item.fund_id))
      .map((item) => {
        const fund = requireFund(state, item.fund_id);
        const category = requireCategoryForFund(state, item.fund_id, item.category_id);
        const remainingAmount = item.status === "planned" ? getRemainingPlannedAmount(state, item) : 0;
        return {
          id: item.id,
          type: "planned" as const,
          fundId: item.fund_id,
          fundName: fund.name,
          categoryId: item.category_id,
          categoryName: category.name,
          date: item.planned_date,
          month: item.scheduled_month,
          description: item.description,
          notes: item.notes,
          amount: item.amount,
          remainingAmount,
          status: item.status,
          auxiliaryLabels: auxiliaryLabelsForSearchResult(state, "planned_item", item.id, item.fund_id),
        };
      }),
    ...state.actual_entries
      .filter((entry) => scopedFundIds.has(entry.fund_id))
      .map((entry) => {
        const fund = requireFund(state, entry.fund_id);
        const category = requireCategoryForFund(state, entry.fund_id, entry.category_id);
        return {
          id: entry.id,
          type: "actual" as const,
          fundId: entry.fund_id,
          fundName: fund.name,
          categoryId: entry.category_id,
          categoryName: category.name,
          date: entry.actual_date,
          month: entry.actual_date.slice(0, 7),
          description: entry.description,
          notes: entry.notes,
          amount: entry.amount,
          remainingAmount: null,
          status: entry.planned_item_id === null ? "unlinked" as const : "linked" as const,
          auxiliaryLabels: auxiliaryLabelsForSearchResult(state, "actual_entry", entry.id, entry.fund_id),
        };
      }),
  ];

  return {
    availableFiscalYears,
    selectedFiscalYear,
    filters: {
      funds: scopedFunds.map(({ id, name }) => ({ id, name })),
      categories: scopedCategories.map(({ id, fund_id, name }) => ({ id, fundId: fund_id, name })),
      auxiliaryLabels: state.classification_tags
        .filter((tag) => tag.kind === "auxiliary")
        .map((tag) => ({ ...tag, kind: "auxiliary" as const }))
        .sort((a, b) => a.id - b.id),
    },
    ...buildSearchResults(results, selectedFiscalYear, options),
  };
}

export function getStaticHeaderAlertsSnapshot(requestedFiscalYear?: number) {
  const state = readStaticDemoState();
  const availableFiscalYears = listAvailableFiscalYears(state);
  const selectedFiscalYear = resolveFiscalYear(availableFiscalYears, requestedFiscalYear);
  if (selectedFiscalYear === null) {
    return { availableFiscalYears, selectedFiscalYear, primary: [], supporting: [] };
  }

  const currentMonth = formatTokyoMonthKey(new Date());
  const overdue = getStaticOverduePlans(state, selectedFiscalYear, currentMonth);
  const funds = sortFunds(state.funds.filter((fund) => fund.fiscal_year === selectedFiscalYear)).map((fund) => ({
    ...fund,
    freeBalance: toFreeBalance(fund.awarded_amount, getFundCommittedAmount(state, fund.id), getFundActualAmount(state, fund.id)),
  }));
  const categories = funds.flatMap((fund) =>
    getStaticFundCategories(state, fund.id).map((category) => ({ ...category, fundId: fund.id, fundName: fund.name })),
  );
  const risk = buildYearEndRiskSummary(funds, sumOverdueByFund(overdue, currentMonth), defaultYearEndRiskThresholds);
  return {
    availableFiscalYears,
    selectedFiscalYear,
    ...buildHeaderAlertCategories(selectedFiscalYear, categories, overdue, risk),
  };
}

function getStaticImportCounts(state: StaticDemoState) {
  return {
    funds: state.funds.length,
    categories: state.categories.length,
    budget_lines: state.budget_lines.length,
    planned_items: state.planned_items.filter((item) => item.status === "planned").length,
    actual_entries: state.actual_entries.length,
    warnings: 0,
  };
}

function getStaticImportMappingSummary(state: StaticDemoState) {
  return {
    mode: "initial" as const,
    counts: getStaticImportCounts(state),
    warning_count_by_code: {},
  };
}

function getStaticReconciliationReport(state: StaticDemoState) {
  const funds = sortFunds(state.funds).map((fund) => {
    const planned = getFundCommittedAmount(state, fund.id);
    const actual = getFundActualAmount(state, fund.id);
    return { fund_code: fund.fund_code, fund_name: fund.name, fiscal_year: fund.fiscal_year,
      expected: { assets: fund.awarded_amount, planned, actual, free_balance: toFreeBalance(fund.awarded_amount, planned, actual) },
      actual: { assets: fund.awarded_amount, planned, actual, free_balance: toFreeBalance(fund.awarded_amount, planned, actual) } };
  });
  const overall = funds.reduce((sum, fund) => ({ assets: sum.assets + fund.expected.assets, planned: sum.planned + fund.expected.planned, actual: sum.actual + fund.expected.actual, free_balance: sum.free_balance + fund.expected.free_balance }), { assets: 0, planned: 0, actual: 0, free_balance: 0 });

  return {
    format_version: 2 as const,
    workbook_path: "static-demo://demo-budget.xlsx",
    db_path: "static-demo://browser-local",
    ok: true,
    overall: {
      expected: overall,
      actual: overall,
    },
    funds,
    mismatches: [],
  };
}

export function getStaticImportHistory() {
  const state = cloneStaticDemoSeedState();

  return [
    {
      id: 1,
      source_filename: DEMO_WORKBOOK_FILENAME,
      imported_at: DEMO_IMPORTED_AT,
      warning_count: 0,
      reconciliation_ok: true,
      mapping_summary: getStaticImportMappingSummary(state),
    },
  ];
}

export function getStaticImportDetail(importId: number) {
  if (importId !== 1) {
    return undefined;
  }

  const state = cloneStaticDemoSeedState();

  return {
    id: 1,
    source_filename: DEMO_WORKBOOK_FILENAME,
    imported_at: DEMO_IMPORTED_AT,
    warning_count: 0,
    mapping_summary: getStaticImportMappingSummary(state),
    warnings: [],
    reconciliation: getStaticReconciliationReport(state),
  };
}

export function getStaticFundSnapshot(fundId: number) {
  const state = readStaticDemoState();
  const fund = state.funds.find((row) => row.id === fundId);
  if (fund === undefined) {
    return {
      fund: undefined,
      categories: [],
      monthlyStatus: [],
      actualEntries: [],
      plannedItems: [],
      plannedItemHistory: [],
    };
  }

  const monthlyStatus = buildFundMonthlyStatus(getStaticMonthlyMovements(state, new Set([fundId])));
  const plannedItemHistory = state.planned_items
    .filter((item) => item.fund_id === fundId && (item.status === "cancelled" || item.status === "completed"))
    .map((item) => {
      const category = requireCategoryForFund(state, item.fund_id, item.category_id);
      return {
      id: item.id,
      plannedDate: item.planned_date,
      scheduledMonth: item.scheduled_month,
      categoryId: item.category_id,
      categoryCode: category.category_code,
      categoryName: category.name,
      description: item.description,
      amount: item.amount,
      remainingAmount: item.status === "completed" ? getRemainingPlannedAmount(state, item) : 0,
      status: item.status,
      notes: item.notes,
      auxiliaryLabels: assignedStaticTags(state, "planned_item", item.id).filter((tag) => tag.kind === "auxiliary"),
      };
    })
    .sort((a, b) => b.scheduledMonth.localeCompare(a.scheduledMonth) || b.id - a.id);

  return {
    fund: {
      id: fund.id,
      name: fund.name,
      fiscalYear: fund.fiscal_year,
      awarded_amount: fund.awarded_amount,
      notes: fund.notes,
      projectTags: assignedStaticTags(state, "fund", fund.id).filter((tag) => tag.kind === "project"),
      auxiliaryLabels: assignedStaticTags(state, "fund", fund.id).filter((tag) => tag.kind === "auxiliary"),
    },
    ...buildFundCategories(getStaticFundCategories(state, fundId)),
    monthlyStatus,
    actualEntries: state.actual_entries
      .filter((entry) => entry.fund_id === fundId)
      .sort((a, b) => b.actual_date.localeCompare(a.actual_date) || b.id - a.id)
      .map((entry) => {
        const category = requireCategoryForFund(state, entry.fund_id, entry.category_id);
        return {
        id: entry.id,
        actualDate: entry.actual_date,
        categoryId: entry.category_id,
        categoryCode: category.category_code,
        categoryName: category.name,
        description: entry.description,
        amount: entry.amount,
        notes: entry.notes,
        auxiliaryLabels: assignedStaticTags(state, "actual_entry", entry.id).filter((tag) => tag.kind === "auxiliary"),
        };
      }),
    plannedItems: state.planned_items
      .filter((item) => item.fund_id === fundId && item.status === "planned")
      .map((item) => {
        const category = requireCategoryForFund(state, item.fund_id, item.category_id);
        return {
        id: item.id,
        plannedDate: item.planned_date,
        scheduledMonth: item.scheduled_month,
        categoryId: item.category_id,
        categoryCode: category.category_code,
        categoryName: category.name,
        description: item.description,
        amount: getRemainingPlannedAmount(state, item),
        notes: item.notes,
        auxiliaryLabels: assignedStaticTags(state, "planned_item", item.id).filter((tag) => tag.kind === "auxiliary"),
        };
      })
      .filter((item) => item.amount > 0)
      .sort((a, b) => a.scheduledMonth.localeCompare(b.scheduledMonth) || a.categoryId - b.categoryId || a.id - b.id),
    plannedItemHistory,
  };
}

export function getStaticClassifications() {
  return listStaticClassifications(readStaticDemoState());
}
