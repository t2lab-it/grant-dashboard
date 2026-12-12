export const CROSS_AGGREGATE_CATEGORY_CODES = [
  "equipment",
  "travel",
  "personnel",
  "other",
  "unset",
] as const;

export type CrossAggregateCategory = (typeof CROSS_AGGREGATE_CATEGORY_CODES)[number];

export const CROSS_AGGREGATE_CATEGORY_LABELS: Record<CrossAggregateCategory, string> = {
  equipment: "物品系",
  travel: "旅費系",
  personnel: "人件費・謝金系",
  other: "その他",
  unset: "未設定",
};

export function isCrossAggregateCategory(value: string): value is CrossAggregateCategory {
  return CROSS_AGGREGATE_CATEGORY_CODES.includes(value as CrossAggregateCategory);
}

export type CrossAggregateCategoryAmounts = {
  crossAggregateCategory: CrossAggregateCategory;
  budgetAmount: number | null;
  plannedAmount: number;
  actualAmount: number;
};

export type FundCategoryAmounts = CrossAggregateCategoryAmounts & {
  id: number;
  categoryCode: string;
  categoryName: string;
};

export type OrderedCategory = FundCategoryAmounts & { displayOrder: number };

export function sumCrossAggregateCategories(rows: OrderedCategory[]): CrossAggregateCategoryAmounts[] {
  const groups = new Map<CrossAggregateCategory, { order: number; id: number; amounts: CrossAggregateCategoryAmounts }>();
  for (const row of rows) {
    const { crossAggregateCategory, budgetAmount, plannedAmount, actualAmount } = row;
    const group = groups.get(crossAggregateCategory);
    if (!group) {
      groups.set(crossAggregateCategory, {
        order: row.displayOrder,
        id: row.id,
        amounts: { crossAggregateCategory, budgetAmount, plannedAmount, actualAmount },
      });
      continue;
    }
    // MIN(display_order) and MIN(id) may come from different categories.
    group.order = Math.min(group.order, row.displayOrder);
    group.id = Math.min(group.id, row.id);
    if (budgetAmount !== null) group.amounts.budgetAmount = (group.amounts.budgetAmount ?? 0) + budgetAmount;
    group.amounts.plannedAmount += plannedAmount;
    group.amounts.actualAmount += actualAmount;
  }
  return [...groups.values()]
    .sort((a, b) => a.order - b.order || a.id - b.id)
    .map((group) => group.amounts);
}

export function buildFundCategories(rows: OrderedCategory[]) {
  return {
    categories: rows.map((row) => ({
      id: row.id,
      categoryCode: row.categoryCode,
      categoryName: row.categoryName,
      crossAggregateCategory: row.crossAggregateCategory,
      budgetAmount: row.budgetAmount,
      plannedAmount: row.plannedAmount,
      actualAmount: row.actualAmount,
    })),
    crossAggregateCategories: sumCrossAggregateCategories(rows),
  };
}
