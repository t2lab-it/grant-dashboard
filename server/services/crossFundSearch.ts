import type Database from "better-sqlite3";
import { resolveFiscalYear } from "../../src/lib/calendar";
import {
  buildSearchResults,
  type SearchAuxiliaryLabel,
  type SearchOptions,
  type SearchResponse,
  type SearchRow,
} from "../../src/contracts/search";
import { LINKED_ACTUALS_CTE, listAvailableFiscalYears, REMAINING_PLANNED_AMOUNT_SQL } from "./financialAggregates";

function listScopedFunds(db: Database.Database, fiscalYear: number) {
  return db
    .prepare(
      `
      SELECT id, name
      FROM funds
      WHERE fiscal_year = ?
      ORDER BY display_order, id
      `,
    )
    .all(fiscalYear) as SearchResponse["filters"]["funds"];
}

function listScopedCategories(db: Database.Database, fiscalYear: number) {
  return db
    .prepare(
      `
      SELECT c.id, c.fund_id AS fundId, c.name
      FROM categories c
      INNER JOIN funds f ON f.id = c.fund_id
      WHERE f.fiscal_year = ?
      ORDER BY f.display_order, f.id, c.display_order, c.id
      `,
    )
    .all(fiscalYear) as SearchResponse["filters"]["categories"];
}

function listAuxiliaryLabels(db: Database.Database) {
  return db
    .prepare(
      `
      SELECT id, kind, name, color
      FROM classification_tags
      WHERE kind = 'auxiliary'
      ORDER BY id
      `,
    )
    .all() as SearchAuxiliaryLabel[];
}

function listAuxiliaryAssignments(db: Database.Database, fiscalYear: number) {
  return db
    .prepare(
      `
      SELECT ca.target_type AS targetType, ca.target_id AS targetId, t.id, t.kind, t.name, t.color
      FROM classification_assignments ca
      INNER JOIN classification_tags t ON t.id = ca.tag_id
      WHERE t.kind = 'auxiliary'
        AND (
          (ca.target_type = 'fund' AND ca.target_id IN (
            SELECT id FROM funds WHERE fiscal_year = @fiscalYear
          ))
          OR (ca.target_type = 'planned_item' AND ca.target_id IN (
            SELECT p.id FROM planned_items p INNER JOIN funds f ON f.id = p.fund_id WHERE f.fiscal_year = @fiscalYear
          ))
          OR (ca.target_type = 'actual_entry' AND ca.target_id IN (
            SELECT ae.id FROM actual_entries ae INNER JOIN funds f ON f.id = ae.fund_id WHERE f.fiscal_year = @fiscalYear
          ))
        )
      ORDER BY t.id
      `,
    )
    .all({ fiscalYear }) as Array<SearchAuxiliaryLabel & { targetType: string; targetId: number }>;
}

function buildAuxiliaryLabelLookup(db: Database.Database, fiscalYear: number) {
  const direct = {
    fund: new Map<number, SearchAuxiliaryLabel[]>(),
    planned_item: new Map<number, SearchAuxiliaryLabel[]>(),
    actual_entry: new Map<number, SearchAuxiliaryLabel[]>(),
  };

  for (const assignment of listAuxiliaryAssignments(db, fiscalYear)) {
    if (
      assignment.targetType !== "fund" &&
      assignment.targetType !== "planned_item" &&
      assignment.targetType !== "actual_entry"
    ) {
      continue;
    }

    const map = direct[assignment.targetType];
    const labels = map.get(assignment.targetId) ?? [];
    labels.push({
      id: assignment.id,
      kind: "auxiliary",
      name: assignment.name,
      color: assignment.color,
    });
    map.set(assignment.targetId, labels);
  }

  return {
    forResult(targetType: "planned_item" | "actual_entry", targetId: number, fundId: number) {
      const inheritedLabels = direct.fund.get(fundId) ?? [];
      const directLabels = direct[targetType].get(targetId) ?? [];
      const labels = new Map<number, SearchRow["auxiliaryLabels"][number]>();

      for (const label of inheritedLabels) {
        labels.set(label.id, { ...label, inherited: true });
      }

      for (const label of directLabels) {
        labels.set(label.id, { ...label, inherited: false });
      }

      return Array.from(labels.values()).sort((a, b) => a.id - b.id);
    },
  };
}

function listSearchRows(db: Database.Database, fiscalYear: number) {
  const labels = buildAuxiliaryLabelLookup(db, fiscalYear);
  const rows = db.prepare<Omit<SearchRow, "auxiliaryLabels">>(`
    WITH ${LINKED_ACTUALS_CTE}
    SELECT p.id, 'planned' AS type, p.fund_id AS fundId, f.name AS fundName,
           p.category_id AS categoryId, c.name AS categoryName,
           p.planned_date AS date, p.scheduled_month AS month,
           p.description, p.amount, p.status, p.notes,
           CASE WHEN p.status = 'planned' THEN ${REMAINING_PLANNED_AMOUNT_SQL} ELSE 0 END AS remainingAmount
    FROM planned_items p
    INNER JOIN funds f ON f.id = p.fund_id
    INNER JOIN categories c ON c.id = p.category_id
    LEFT JOIN linked_actuals la ON la.planned_item_id = p.id
    WHERE f.fiscal_year = @fiscalYear
    UNION ALL
    SELECT a.id, 'actual', a.fund_id, f.name, a.category_id, c.name,
           a.actual_date, SUBSTR(a.actual_date, 1, 7), a.description, a.amount,
           CASE WHEN a.planned_item_id IS NULL THEN 'unlinked' ELSE 'linked' END, a.notes, NULL
    FROM actual_entries a
    INNER JOIN funds f ON f.id = a.fund_id
    INNER JOIN categories c ON c.id = a.category_id
    WHERE f.fiscal_year = @fiscalYear
  `).all({ fiscalYear });

  return rows.map((row) => ({
    ...row,
    auxiliaryLabels: labels.forResult(row.type === "planned" ? "planned_item" : "actual_entry", row.id, row.fundId),
  }));
}

export function getCrossFundSearchSnapshot(
  db: Database.Database,
  options: SearchOptions = {},
): SearchResponse {
  const availableFiscalYears = listAvailableFiscalYears(db);
  const selectedFiscalYear = resolveFiscalYear(availableFiscalYears, options.fiscalYear, options.today);
  const rows = selectedFiscalYear === null ? [] : listSearchRows(db, selectedFiscalYear);
  return {
    availableFiscalYears,
    selectedFiscalYear,
    filters: selectedFiscalYear === null ? { funds: [], categories: [], auxiliaryLabels: [] } : {
      funds: listScopedFunds(db, selectedFiscalYear),
      categories: listScopedCategories(db, selectedFiscalYear),
      auxiliaryLabels: listAuxiliaryLabels(db),
    },
    ...buildSearchResults(rows, selectedFiscalYear, options),
  };
}
