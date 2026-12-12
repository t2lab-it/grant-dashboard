import type Database from "better-sqlite3";
import type { CrossAggregateCategory, OrderedCategory } from "../../src/contracts/crossAggregateCategory";
import type { MonthlyMovement } from "../../src/contracts/monthlySummary";

type Scope = { fiscalYear?: number; fundId?: number };

type FundAggregateRow = {
  fiscal_year: number;
  id: number;
  fund_code: string;
  name: string;
  display_order: number;
  awarded_amount: number;
  committed_amount: number;
  actual_amount: number;
  linkedActualAmount: number;
  pendingPlannedCount: number;
};

type CategoryAggregateRow = OrderedCategory & {
  fundId: number;
  fundCode: string | null;
  fundName: string;
};

type MonthlyAggregateRow = MonthlyMovement & {
  fiscalYear: number;
  fundId: number;
  crossAggregateCategory: CrossAggregateCategory;
};

type FundRemainingPlannedItemRow = {
  id: number;
  plannedDate: string;
  scheduledMonth: string;
  categoryId: number;
  categoryCode: string;
  categoryName: string;
  description: string;
  amount: number;
  notes: string;
};

export const LINKED_ACTUALS_CTE = `
  linked_actuals AS (
    SELECT planned_item_id, SUM(amount) AS linked_amount
    FROM actual_entries
    WHERE planned_item_id IS NOT NULL
    GROUP BY planned_item_id
  )
`;

export const REMAINING_PLANNED_AMOUNT_SQL = "MAX(p.amount - COALESCE(la.linked_amount, 0), 0)";

// Keep payments as separate movements on their actual dates. A plan contributes
// only its outstanding amount, once, in its scheduled month.
const MOVEMENTS_CTE = `
  scoped_funds AS (
    SELECT * FROM funds
    WHERE (@fiscalYear IS NULL OR fiscal_year = @fiscalYear)
      AND (@fundId IS NULL OR id = @fundId)
  ),
  ${LINKED_ACTUALS_CTE},
  movements AS (
    SELECT p.fund_id, p.category_id, p.scheduled_month AS month,
           ${REMAINING_PLANNED_AMOUNT_SQL} AS planned, 0 AS actual,
           1 AS pending, 0 AS linked
    FROM planned_items p
    INNER JOIN scoped_funds f ON f.id = p.fund_id
    LEFT JOIN linked_actuals la ON la.planned_item_id = p.id
    WHERE p.status = 'planned'
    UNION ALL
    SELECT a.fund_id, a.category_id, SUBSTR(a.actual_date, 1, 7), 0, a.amount,
           0, CASE WHEN a.planned_item_id IS NOT NULL THEN a.amount ELSE 0 END
    FROM actual_entries a
    INNER JOIN scoped_funds f ON f.id = a.fund_id
  )
`;

function scopeParams({ fiscalYear, fundId }: Scope) {
  return { fiscalYear: fiscalYear ?? null, fundId: fundId ?? null };
}

export function toFreeBalance(assets: number, committed: number, actual: number) {
  return assets - committed - actual;
}

export function listAvailableFiscalYears(db: Database.Database) {
  return db.prepare<{ fiscal_year: number }>("SELECT DISTINCT fiscal_year FROM funds ORDER BY fiscal_year")
    .all().map((row) => row.fiscal_year);
}

export function listFundAggregateRows(db: Database.Database, scope: Scope = {}) {
  return db.prepare<FundAggregateRow>(`
    WITH ${MOVEMENTS_CTE}
    SELECT f.id, f.fund_code, f.fiscal_year, f.name, f.display_order, f.awarded_amount,
           COALESCE(SUM(m.planned), 0) AS committed_amount,
           COALESCE(SUM(m.actual), 0) AS actual_amount,
           COALESCE(SUM(m.linked), 0) AS linkedActualAmount,
           COALESCE(SUM(m.pending), 0) AS pendingPlannedCount
    FROM scoped_funds f
    LEFT JOIN movements m ON m.fund_id = f.id
    GROUP BY f.id
    ORDER BY f.display_order, f.id
  `).all(scopeParams(scope));
}

export function sumFundAmounts(funds: FundAggregateRow[]) {
  return {
    assets: funds.reduce((sum, fund) => sum + fund.awarded_amount, 0),
    committed: funds.reduce((sum, fund) => sum + fund.committed_amount, 0),
    actual: funds.reduce((sum, fund) => sum + fund.actual_amount, 0),
  };
}

export function listCategoryAggregateRows(db: Database.Database, scope: Scope) {
  return db.prepare<CategoryAggregateRow>(`
    WITH ${MOVEMENTS_CTE},
    budgets AS (
      SELECT category_id, SUM(amount) AS budget
      FROM budget_lines
      GROUP BY category_id
    )
    SELECT f.id AS fundId, f.fund_code AS fundCode, f.name AS fundName,
           c.id, c.category_code AS categoryCode, c.name AS categoryName,
           c.display_order AS displayOrder, c.cross_aggregate_category AS crossAggregateCategory,
           b.budget AS budgetAmount,
           COALESCE(SUM(m.planned), 0) AS plannedAmount,
           COALESCE(SUM(m.actual), 0) AS actualAmount
    FROM scoped_funds f
    INNER JOIN categories c ON c.fund_id = f.id
    LEFT JOIN budgets b ON b.category_id = c.id
    LEFT JOIN movements m ON m.category_id = c.id AND m.fund_id = c.fund_id
    GROUP BY c.id
    ORDER BY f.display_order, f.id, c.display_order, c.id
  `).all(scopeParams(scope));
}

export function groupRowsBy<T, K>(rows: T[], keyOf: (row: T) => K) {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

export function listMonthlyMovements(db: Database.Database, scope: Scope = {}) {
  return db.prepare<MonthlyAggregateRow>(`
    WITH ${MOVEMENTS_CTE}
    SELECT f.fiscal_year AS fiscalYear, f.id AS fundId,
           c.cross_aggregate_category AS crossAggregateCategory, m.month,
           SUM(m.planned) AS plannedAmount, SUM(m.actual) AS actualAmount
    FROM movements m
    INNER JOIN scoped_funds f ON f.id = m.fund_id
    INNER JOIN categories c ON c.id = m.category_id
    GROUP BY f.id, c.cross_aggregate_category, m.month
    ORDER BY m.month
  `).all(scopeParams(scope));
}

export function listFundRemainingPlannedItemRows(
  db: Database.Database,
  fundId: number,
): FundRemainingPlannedItemRow[] {
  return db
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
        ${REMAINING_PLANNED_AMOUNT_SQL} AS amount,
        p.notes
      FROM planned_items p
      INNER JOIN categories c ON c.id = p.category_id
      LEFT JOIN linked_actuals la ON la.planned_item_id = p.id
      WHERE p.fund_id = ? AND p.status = 'planned' AND ${REMAINING_PLANNED_AMOUNT_SQL} > 0
      ORDER BY p.scheduled_month, c.display_order, c.id, p.id
      `,
    )
    .all(fundId) as FundRemainingPlannedItemRow[];
}
