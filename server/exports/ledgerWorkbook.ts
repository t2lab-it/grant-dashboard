import type Database from "better-sqlite3";
import { createRequire } from "node:module";
import {
  CROSS_AGGREGATE_CATEGORY_LABELS,
  type CrossAggregateCategory,
} from "../../src/contracts/crossAggregateCategory";
import { inferJapaneseFiscalYear, resolveFiscalYear } from "../../src/lib/calendar";
import { normalizeFiscalYearMovements } from "../../src/contracts/monthlySummary";
import {
  LINKED_ACTUALS_CTE,
  REMAINING_PLANNED_AMOUNT_SQL,
  listAvailableFiscalYears,
  listCategoryAggregateRows,
  listFundAggregateRows,
  listMonthlyMovements,
  sumFundAmounts,
  toFreeBalance,
} from "../services/financialAggregates";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx") as typeof import("xlsx");

type SheetName = "概要" | "予算別サマリ" | "費目別サマリ" | "月別推移" | "計画明細" | "実績明細";
const AMOUNT_FORMAT = "#,##0";
const RATE_FORMAT = "0.0%";

type CellValue = string | number | null;

type PlannedDetailRow = {
  plannedRef: string | null;
  fundId: number;
  fundCode: string | null;
  fundName: string;
  categoryId: number;
  categoryCode: string | null;
  categoryName: string;
  crossAggregateCategory: CrossAggregateCategory;
  plannedDate: string;
  scheduledMonth: string;
  description: string;
  plannedAmount: number;
  remainingPlannedAmount: number;
  status: string;
  notes: string;
};

type ActualDetailRow = {
  fundId: number;
  fundCode: string | null;
  fundName: string;
  categoryId: number;
  categoryCode: string | null;
  categoryName: string;
  crossAggregateCategory: CrossAggregateCategory;
  actualDate: string;
  description: string;
  amount: number;
  plannedRef: string | null;
  notes: string;
};

type LatestImportWarningRow = {
  warningCount: number;
};

export class LedgerWorkbookError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
  }
}

export type LedgerWorkbookOptions = {
  fiscalYear?: number;
  fundId?: number;
  exportedAt?: Date;
};

function assertFundMatchesFiscalYear(db: Database.Database, fiscalYear: number, fundId: number | undefined) {
  if (fundId === undefined) {
    return;
  }

  const fund = db
    .prepare("SELECT fiscal_year AS fiscalYear FROM funds WHERE id = ?")
    .get(fundId) as { fiscalYear: number } | undefined;
  if (fund === undefined) {
    throw new LedgerWorkbookError(404, "Fund not found");
  }
  if (fund.fiscalYear !== fiscalYear) {
    throw new LedgerWorkbookError(400, "Fund does not belong to the requested fiscal year");
  }
}

function getLatestImportWarningCount(db: Database.Database) {
  const row = db
    .prepare(
      `
      SELECT warning_count AS warningCount
      FROM imports
      ORDER BY imported_at DESC, id DESC
      LIMIT 1
      `,
    )
    .get() as LatestImportWarningRow | undefined;

  return row?.warningCount ?? 0;
}

function listPlannedDetails(
  db: Database.Database,
  fiscalYear: number,
  fundId: number | undefined,
) {
  return db
    .prepare(
      `
      WITH ${LINKED_ACTUALS_CTE}
      SELECT
        p.planned_ref AS plannedRef,
        f.id AS fundId,
        f.fund_code AS fundCode,
        f.name AS fundName,
        c.id AS categoryId,
        c.category_code AS categoryCode,
        c.name AS categoryName,
        c.cross_aggregate_category AS crossAggregateCategory,
        p.planned_date AS plannedDate,
        p.scheduled_month AS scheduledMonth,
        p.description,
        p.amount AS plannedAmount,
        CASE
          WHEN p.status = 'planned' THEN ${REMAINING_PLANNED_AMOUNT_SQL}
          ELSE 0
        END AS remainingPlannedAmount,
        p.status,
        p.notes
      FROM planned_items p
      INNER JOIN funds f ON f.id = p.fund_id
      INNER JOIN categories c ON c.id = p.category_id
      LEFT JOIN linked_actuals la ON la.planned_item_id = p.id
      WHERE f.fiscal_year = @fiscalYear AND (@fundId IS NULL OR f.id = @fundId)
      ORDER BY p.scheduled_month, p.planned_date, f.display_order, f.id, c.display_order, c.id, p.id
      `,
    )
    .all({ fiscalYear, fundId }) as PlannedDetailRow[];
}

function listActualDetails(
  db: Database.Database,
  fiscalYear: number,
  fundId: number | undefined,
) {
  return db
    .prepare(
      `
      SELECT
        f.id AS fundId,
        f.fund_code AS fundCode,
        f.name AS fundName,
        c.id AS categoryId,
        c.category_code AS categoryCode,
        c.name AS categoryName,
        c.cross_aggregate_category AS crossAggregateCategory,
        ae.actual_date AS actualDate,
        ae.description,
        ae.amount,
        p.planned_ref AS plannedRef,
        ae.notes
      FROM actual_entries ae
      INNER JOIN funds f ON f.id = ae.fund_id
      INNER JOIN categories c ON c.id = ae.category_id
      LEFT JOIN planned_items p ON p.id = ae.planned_item_id
      WHERE f.fiscal_year = @fiscalYear AND (@fundId IS NULL OR f.id = @fundId)
      ORDER BY ae.actual_date, f.display_order, f.id, c.display_order, c.id, ae.id
      `,
    )
    .all({ fiscalYear, fundId }) as ActualDetailRow[];
}

function crossAggregateLabel(value: CrossAggregateCategory) {
  return CROSS_AGGREGATE_CATEGORY_LABELS[value] ?? value;
}

function createSheet(rows: CellValue[][], amountColumns: number[] = [], rateColumns: number[] = []) {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const range = XLSX.utils.decode_range(sheet["!ref"] ?? "A1:A1");
  for (let row = range.s.r + 1; row <= range.e.r; row += 1) {
    for (const column of amountColumns) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
      if (cell && typeof cell.v === "number") {
        cell.z = AMOUNT_FORMAT;
      }
    }
    for (const column of rateColumns) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
      if (cell && typeof cell.v === "number") {
        cell.z = RATE_FORMAT;
      }
    }
  }

  sheet["!cols"] = rows[0]?.map((header) => ({ wch: Math.max(12, String(header ?? "").length + 4) }));
  return sheet;
}

function appendSheet(
  workbook: import("xlsx").WorkBook,
  sheetName: SheetName,
  rows: CellValue[][],
  amountColumns: number[] = [],
  rateColumns: number[] = [],
) {
  XLSX.utils.book_append_sheet(workbook, createSheet(rows, amountColumns, rateColumns), sheetName);
}

export function buildLedgerWorkbookExport(db: Database.Database, options: LedgerWorkbookOptions) {
  const exportedAt = options.exportedAt ?? new Date();
  // An explicit export year must never silently move to a different year.
  const fiscalYear = options.fiscalYear
    ?? resolveFiscalYear(listAvailableFiscalYears(db), undefined, exportedAt)
    ?? inferJapaneseFiscalYear(exportedAt);
  assertFundMatchesFiscalYear(db, fiscalYear, options.fundId);

  const scope = { fiscalYear, fundId: options.fundId };
  const fundSummaries = listFundAggregateRows(db, scope);
  const categorySummaries = listCategoryAggregateRows(db, scope);
  const monthlyTrendRows = normalizeFiscalYearMovements(fiscalYear, listMonthlyMovements(db, scope));
  const plannedDetails = listPlannedDetails(db, fiscalYear, options.fundId);
  const actualDetails = listActualDetails(db, fiscalYear, options.fundId);
  const { assets: totalAssets, committed: totalPlanned, actual: totalActual } = sumFundAmounts(fundSummaries);
  const freeBalance = toFreeBalance(totalAssets, totalPlanned, totalActual);
  const latestImportWarningCount = getLatestImportWarningCount(db);
  const unsetCrossAggregateCategoryCount = categorySummaries.filter((row) => row.crossAggregateCategory === "unset").length;
  const workbook = XLSX.utils.book_new();

  appendSheet(
    workbook,
    "概要",
    [
      ["項目", "値"],
      ["出力日時", exportedAt.toISOString()],
      ["対象年度", fiscalYear],
      ["対象範囲", options.fundId === undefined ? "年度全体" : "単一予算"],
      ["予算数", fundSummaries.length],
      ["予算総額", totalAssets],
      ["執行予定額", totalPlanned],
      ["執行済額", totalActual],
      ["残高", freeBalance],
      ["latest_import_warning_count", latestImportWarningCount],
      ["cross_aggregate_category_unset_count", unsetCrossAggregateCategoryCount],
    ],
    [1],
  );

  appendSheet(
    workbook,
    "予算別サマリ",
    [
      ["予算ID", "fund_code", "予算名", "年度", "交付額", "執行予定額", "執行済額", "残高", "予算消化率", "残高率"],
      ...fundSummaries.map((row) => {
        const balance = toFreeBalance(row.awarded_amount, row.committed_amount, row.actual_amount);
        return [
          row.id,
          row.fund_code,
          row.name,
          row.fiscal_year,
          row.awarded_amount,
          row.committed_amount,
          row.actual_amount,
          balance,
          row.awarded_amount === 0 ? 0 : (row.committed_amount + row.actual_amount) / row.awarded_amount,
          row.awarded_amount === 0 ? 0 : balance / row.awarded_amount,
        ];
      }),
    ],
    [4, 5, 6, 7],
    [8, 9],
  );

  appendSheet(
    workbook,
    "費目別サマリ",
    [
      ["予算ID", "fund_code", "予算名", "費目ID", "category_code", "費目名", "横断集計カテゴリ", "予算額", "執行予定額", "執行済額", "残高"],
      ...categorySummaries.map((row) => [
        row.fundId,
        row.fundCode,
        row.fundName,
        row.id,
        row.categoryCode,
        row.categoryName,
        crossAggregateLabel(row.crossAggregateCategory),
        row.budgetAmount,
        row.plannedAmount,
        row.actualAmount,
        (row.budgetAmount ?? 0) - row.plannedAmount - row.actualAmount,
      ]),
    ],
    [7, 8, 9, 10],
  );

  let cumulative = 0;
  appendSheet(
    workbook,
    "月別推移",
    [
      ["月", "執行予定額", "執行済額", "月合計", "累計", "残高"],
      ...monthlyTrendRows.map((row) => {
        const monthlyTotal = row.plannedAmount + row.actualAmount;
        cumulative += monthlyTotal;
        return [
          row.month,
          row.plannedAmount,
          row.actualAmount,
          monthlyTotal,
          cumulative,
          totalAssets - cumulative,
        ];
      }),
    ],
    [1, 2, 3, 4, 5],
  );

  appendSheet(
    workbook,
    "計画明細",
    [
      ["planned_ref", "予算ID", "fund_code", "予算名", "費目ID", "category_code", "費目名", "横断集計カテゴリ", "立案日", "執行予定月", "説明", "計画金額", "残予定額", "ステータス", "メモ"],
      ...plannedDetails.map((row) => [
        row.plannedRef,
        row.fundId,
        row.fundCode,
        row.fundName,
        row.categoryId,
        row.categoryCode,
        row.categoryName,
        crossAggregateLabel(row.crossAggregateCategory),
        row.plannedDate,
        row.scheduledMonth,
        row.description,
        row.plannedAmount,
        row.remainingPlannedAmount,
        row.status,
        row.notes,
      ]),
    ],
    [11, 12],
  );

  appendSheet(
    workbook,
    "実績明細",
    [
      ["予算ID", "fund_code", "予算名", "費目ID", "category_code", "費目名", "横断集計カテゴリ", "実績日", "説明", "金額", "planned_ref", "メモ"],
      ...actualDetails.map((row) => [
        row.fundId,
        row.fundCode,
        row.fundName,
        row.categoryId,
        row.categoryCode,
        row.categoryName,
        crossAggregateLabel(row.crossAggregateCategory),
        row.actualDate,
        row.description,
        row.amount,
        row.plannedRef,
        row.notes,
      ]),
    ],
    [9],
  );

  const filename = options.fundId === undefined
    ? `ledger-${fiscalYear}.xlsx`
    : `ledger-${fiscalYear}-fund-${options.fundId}.xlsx`;

  return {
    filename,
    buffer: XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer,
  };
}
