import type { StaticDemoBudgetLine, StaticDemoCategory, StaticDemoFund, StaticDemoPlannedItem, StaticDemoState } from "./staticDemoData";
import { isCrossAggregateCategory, type CrossAggregateCategory } from "../contracts/crossAggregateCategory";
import { buildOverviewMonthlyStatus, type MonthlyMovement } from "../contracts/monthlySummary";

export function nextId(rows: Array<{ id: number }>) {
  return rows.reduce((maxId, row) => Math.max(maxId, row.id), 0) + 1;
}

export function requireFund(state: StaticDemoState, fundId: number) {
  const fund = state.funds.find((row) => row.id === fundId);
  if (fund === undefined) {
    throw new Error("Fund not found");
  }

  return fund;
}

export function requireCategoryForFund(state: StaticDemoState, fundId: number, categoryId: number) {
  requireFund(state, fundId);
  const category = state.categories.find((row) => row.id === categoryId);
  if (category === undefined) {
    throw new Error("Category not found");
  }

  if (category.fund_id !== fundId) {
    throw new Error("Category does not belong to fund");
  }

  return category;
}

export function listStaticClassifications(state: StaticDemoState) {
  return {
    projectTags: state.classification_tags.filter((tag) => tag.kind === "project"),
    auxiliaryLabels: state.classification_tags.filter((tag) => tag.kind === "auxiliary"),
  };
}

export function requireTagKind(state: StaticDemoState, tagId: number, kind: "project" | "auxiliary") {
  const tag = state.classification_tags.find((row) => row.id === tagId);
  if (tag?.kind !== kind) {
    throw new Error("Invalid classification assignment");
  }

  return tag;
}

export function replaceStaticAssignments(
  state: StaticDemoState,
  targetType: "fund" | "planned_item" | "actual_entry",
  targetId: number,
  kind: "project" | "auxiliary",
  tagIds: number[] = [],
) {
  const uniqueTagIds = Array.from(new Set(tagIds));
  for (const tagId of uniqueTagIds) {
    requireTagKind(state, tagId, kind);
  }

  state.classification_assignments = state.classification_assignments.filter((assignment) => {
    if (assignment.target_type !== targetType || assignment.target_id !== targetId) {
      return true;
    }

    const tag = state.classification_tags.find((row) => row.id === assignment.tag_id);
    return tag?.kind !== kind;
  });

  for (const tagId of uniqueTagIds) {
    state.classification_assignments.push({
      tag_id: tagId,
      target_type: targetType,
      target_id: targetId,
    });
  }
}

export function assignedStaticTags(
  state: StaticDemoState,
  targetType: "fund" | "planned_item" | "actual_entry",
  targetId: number,
) {
  return state.classification_assignments
    .filter((assignment) => assignment.target_type === targetType && assignment.target_id === targetId)
    .flatMap((assignment) => {
      const tag = state.classification_tags.find((row) => row.id === assignment.tag_id);
      return tag === undefined ? [] : [tag];
    })
    .sort((a, b) => a.id - b.id);
}

export function auxiliaryLabelsForSearchResult(
  state: StaticDemoState,
  targetType: "planned_item" | "actual_entry",
  targetId: number,
  fundId: number,
) {
  const labels = new Map<number, { id: number; kind: "auxiliary"; name: string; color: string; inherited: boolean }>();

  for (const tag of assignedStaticTags(state, "fund", fundId).filter((tag) => tag.kind === "auxiliary")) {
    labels.set(tag.id, { ...tag, kind: "auxiliary", inherited: true });
  }

  for (const tag of assignedStaticTags(state, targetType, targetId).filter((tag) => tag.kind === "auxiliary")) {
    labels.set(tag.id, { ...tag, kind: "auxiliary", inherited: false });
  }

  return Array.from(labels.values()).sort((a, b) => a.id - b.id);
}

export function getLinkedActuals(state: StaticDemoState, plannedItemId: number) {
  return state.actual_entries.filter((entry) => entry.planned_item_id === plannedItemId);
}

export function getRemainingPlannedAmount(state: StaticDemoState, plannedItem: StaticDemoPlannedItem) {
  const linkedAmount = getLinkedActuals(state, plannedItem.id).reduce((sum, entry) => sum + entry.amount, 0);
  return Math.max(plannedItem.amount - linkedAmount, 0);
}

export function getFundCommittedAmount(state: StaticDemoState, fundId: number) {
  return state.planned_items
    .filter((item) => item.fund_id === fundId && item.status === "planned")
    .reduce((sum, item) => sum + getRemainingPlannedAmount(state, item), 0);
}

export function getFundActualAmount(state: StaticDemoState, fundId: number) {
  return state.actual_entries
    .filter((entry) => entry.fund_id === fundId)
    .reduce((sum, entry) => sum + entry.amount, 0);
}

function getStaticCategoryAmounts(state: StaticDemoState, categoryId: number) {
  const budgetAmount = sumBudgetLines(state.budget_lines.filter((line) => line.category_id === categoryId));
  const plannedAmount = state.planned_items
    .filter((item) => item.category_id === categoryId && item.status === "planned")
    .reduce((sum, item) => sum + getRemainingPlannedAmount(state, item), 0);
  const actualAmount = state.actual_entries
    .filter((entry) => entry.category_id === categoryId)
    .reduce((sum, entry) => sum + entry.amount, 0);
  return { budgetAmount, plannedAmount, actualAmount };
}

export function getStaticFundCategories(state: StaticDemoState, fundId: number) {
  return sortCategories(state.categories.filter((category) => category.fund_id === fundId))
    .map((category) => ({
      id: category.id,
      categoryCode: category.category_code,
      categoryName: category.name,
      displayOrder: category.display_order,
      crossAggregateCategory: category.cross_aggregate_category,
      ...getStaticCategoryAmounts(state, category.id),
    }));
}

export function toFreeBalance(assets: number, committed: number, actual: number) {
  return assets - committed - actual;
}

export function sumBudgetLines(lines: StaticDemoBudgetLine[]) {
  if (lines.every((line) => line.amount === null)) {
    return null;
  }

  return lines.reduce((sum, row) => sum + (row.amount ?? 0), 0);
}

export function requireCrossAggregateCategory(value: unknown): CrossAggregateCategory {
  if (typeof value !== "string" || !isCrossAggregateCategory(value)) {
    throw new Error("Invalid cross aggregate category");
  }

  return value;
}

export function sortFunds(funds: StaticDemoFund[]) {
  return [...funds].sort((a, b) => a.display_order - b.display_order || a.id - b.id);
}

export function sortCategories(categories: StaticDemoCategory[]) {
  return [...categories].sort((a, b) => a.display_order - b.display_order || a.id - b.id);
}

export function listAvailableFiscalYears(state: StaticDemoState) {
  return Array.from(new Set(state.funds.map((fund) => fund.fiscal_year))).sort((a, b) => a - b);
}

export function getOverviewMonthlyStatus(state: StaticDemoState, totalAssets: number, fiscalYear: number) {
  const matchingFundIds = new Set(
    state.funds.filter((fund) => fund.fiscal_year === fiscalYear).map((fund) => fund.id),
  );

  return buildOverviewMonthlyStatus(
    totalAssets,
    fiscalYear,
    getStaticMonthlyMovements(state, matchingFundIds),
  );
}

export function getStaticMonthlyMovements(
  state: StaticDemoState,
  matchingFundIds: Set<number>,
  crossAggregateCategory?: CrossAggregateCategory,
): MonthlyMovement[] {
  const byMonth = new Map<string, MonthlyMovement>();
  const matchesCategory = (categoryId: number) => {
    if (crossAggregateCategory === undefined) {
      return true;
    }

    const category = state.categories.find((row) => row.id === categoryId);
    return category !== undefined && category.cross_aggregate_category === crossAggregateCategory;
  };

  for (const item of state.planned_items) {
    if (item.status !== "planned" || !matchingFundIds.has(item.fund_id) || !matchesCategory(item.category_id)) {
      continue;
    }

    const current = byMonth.get(item.scheduled_month) ?? {
      month: item.scheduled_month,
      plannedAmount: 0,
      actualAmount: 0,
    };
    current.plannedAmount += getRemainingPlannedAmount(state, item);
    byMonth.set(item.scheduled_month, current);
  }

  for (const entry of state.actual_entries) {
    if (!matchingFundIds.has(entry.fund_id) || !matchesCategory(entry.category_id)) {
      continue;
    }

    const month = entry.actual_date.slice(0, 7);
    const current = byMonth.get(month) ?? { month, plannedAmount: 0, actualAmount: 0 };
    current.actualAmount += entry.amount;
    byMonth.set(month, current);
  }

  return Array.from(byMonth.values());
}
