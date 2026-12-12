import type { ImportHistoryItem } from "./imports";
import type { YearEndRiskFund, YearEndRiskKind, YearEndRiskSummary } from "./yearEndRisk";

export type HeaderAlertKey =
  | "budget_overrun"
  | "reconciliation_mismatch"
  | "overdue"
  | "year_end_risk"
  | "import_warning";

export type HeaderAlertSeverity = "danger" | "warning" | "supporting";

export type HeaderAlertYearEndRisk = {
  kind: YearEndRiskKind;
  label: string;
  amount: number;
  rate?: number;
};

export type HeaderAlertDetailTone = YearEndRiskKind | "budget_overrun" | "overdue";

export type HeaderAlertDetail = {
  id: string;
  label: string;
  labelTone?: HeaderAlertDetailTone;
  title?: string;
  amount: number;
  rate?: number;
};

export type HeaderAlertItem = {
  id: string;
  title: string;
  description?: string;
  href: string;
  amount?: number;
  details?: HeaderAlertDetail[];
  yearEndRisks?: HeaderAlertYearEndRisk[];
};

export type HeaderAlertCategory = {
  key: HeaderAlertKey;
  label: string;
  severity: HeaderAlertSeverity;
  count: number;
  description?: string;
  items: HeaderAlertItem[];
};

export type HeaderAlertsResponse = {
  availableFiscalYears: number[];
  selectedFiscalYear: number | null;
  primary: HeaderAlertCategory[];
  supporting: HeaderAlertCategory[];
};

const headerYearEndRiskLabels: Record<YearEndRiskKind, string> = {
  overdue_planned: "期限超過予定",
  excess_balance: "残高過多",
  low_balance: "残高不足",
  negative_balance: "残高不足",
};

const HEADER_YEAR_END_RISK_ORDER: YearEndRiskKind[] = [
  "negative_balance",
  "low_balance",
  "excess_balance",
  "overdue_planned",
];

function sortHeaderYearEndRiskKinds(riskKinds: YearEndRiskKind[]) {
  return [...riskKinds].sort(
    (left, right) => HEADER_YEAR_END_RISK_ORDER.indexOf(left) - HEADER_YEAR_END_RISK_ORDER.indexOf(right),
  );
}

function toHeaderYearEndRisk(risk: YearEndRiskFund, kind: YearEndRiskKind): HeaderAlertYearEndRisk {
  if (kind === "overdue_planned") {
    return {
      kind,
      label: headerYearEndRiskLabels[kind],
      amount: risk.overduePlannedAmount,
    };
  }

  const rate =
    risk.plannedBalanceRate ?? (risk.awardedAmount > 0 ? (risk.plannedBalance / risk.awardedAmount) * 100 : undefined);

  return {
    kind,
    label: headerYearEndRiskLabels[kind],
    amount: risk.plannedBalance,
    ...(rate === undefined ? {} : { rate }),
  };
}

export function toHeaderYearEndRisks(risk: YearEndRiskFund): HeaderAlertYearEndRisk[] {
  return sortHeaderYearEndRiskKinds(risk.riskKinds).map((kind) => toHeaderYearEndRisk(risk, kind));
}

type LatestImport = Omit<ImportHistoryItem, "mapping_summary"> | null;

type AlertCategoryAmounts = {
  id: number;
  fundId: number;
  fundName: string;
  categoryName: string;
  budgetAmount: number | null;
  plannedAmount: number;
  actualAmount: number;
};

export type PlannedAlertRow = {
  id: number;
  fundId: number;
  fundName: string;
  month: string;
  description: string;
  plannedAmount: number;
};

const MAX_ITEMS = 3;

function buildFundHref(fundId: number, fiscalYear: number) {
  return `/funds/${fundId}?year=${fiscalYear}`;
}

function createCategory(
  key: HeaderAlertCategory["key"],
  label: string,
  severity: HeaderAlertCategory["severity"],
  count: number,
  items: HeaderAlertItem[],
): HeaderAlertCategory | null {
  if (count <= 0) {
    return null;
  }

  return {
    key,
    label,
    severity,
    count,
    items: items.slice(0, MAX_ITEMS),
  };
}

type FundGroupedDetailRow = {
  fundId: number;
  fundName: string;
  detail: HeaderAlertDetail;
};

function groupAlertDetailsByFund(rows: FundGroupedDetailRow[], fiscalYear: number): HeaderAlertItem[] {
  const itemsByFundId = new Map<number, HeaderAlertItem>();

  for (const row of rows) {
    const current = itemsByFundId.get(row.fundId);

    if (current === undefined) {
      itemsByFundId.set(row.fundId, {
        id: `fund-${row.fundId}`,
        title: row.fundName,
        href: buildFundHref(row.fundId, fiscalYear),
        details: [row.detail],
      });
      continue;
    }

    current.details?.push(row.detail);
  }

  return Array.from(itemsByFundId.values());
}

function buildBudgetOverrunCategory(categories: AlertCategoryAmounts[], fiscalYear: number) {
  const rows = categories
    .flatMap(({ id, fundId, fundName, categoryName, budgetAmount, plannedAmount, actualAmount }) => {
      if (budgetAmount === null) return [];
      const amount = budgetAmount - plannedAmount - actualAmount;
      return amount < 0 ? [{ id: `${fundId}-${id}`, fundId, fundName, categoryName, amount }] : [];
    })
    .sort((left, right) => left.amount - right.amount);
  return createCategory(
    "budget_overrun",
    "予算超過",
    "danger",
    rows.length,
    groupAlertDetailsByFund(
      rows.map((row) => ({
        fundId: row.fundId,
        fundName: row.fundName,
        detail: {
          id: row.id,
          label: row.categoryName,
          labelTone: "budget_overrun",
          amount: row.amount,
        },
      })),
      fiscalYear,
    ),
  );
}

function buildReconciliationCategory(latestImport: LatestImport) {
  if (latestImport === null) {
    return null;
  }

  const status = latestImport.reconciliation_ok;
  if (status === true) return null;
  return createCategory("reconciliation_mismatch", status === null ? "履歴読込不可" : "不整合", status === null ? "warning" : "danger", 1, [
    {
      id: `import-${latestImport.id}`,
      title: latestImport.source_filename,
      description: status === null ? "最新インポートの照合履歴を読み込めません。履歴の詳細を確認してください。" : "最新インポートの照合に不整合があります。",
      href: `/imports/${latestImport.id}`,
    },
  ]);
}

function buildOverdueCategory(rows: PlannedAlertRow[], fiscalYear: number) {
  return createCategory(
    "overdue",
    "期限超過",
    "warning",
    rows.length,
    groupAlertDetailsByFund(
      [...rows].sort((a, b) =>
        a.month.localeCompare(b.month) || b.plannedAmount - a.plannedAmount || a.id - b.id,
      ).map((row) => ({
        fundId: row.fundId,
        fundName: row.fundName,
        detail: {
          id: `planned-${row.id}`,
          label: row.month,
          labelTone: "overdue",
          title: row.description,
          amount: row.plannedAmount,
        },
      })),
      fiscalYear,
    ),
  );
}

function buildYearEndRiskCategory(summary: YearEndRiskSummary, fiscalYear: number) {
  return createCategory(
    "year_end_risk",
    "年度末注意",
    "warning",
    summary.riskFundCount,
    summary.risks.map((risk) => ({
      id: `fund-${risk.fundId}`,
      title: risk.fundName,
      href: buildFundHref(risk.fundId, fiscalYear),
      yearEndRisks: toHeaderYearEndRisks(risk),
    })),
  );
}

function buildImportWarningCategory(latestImport: LatestImport) {
  if (latestImport === null || latestImport.warning_count <= 0) {
    return null;
  }

  return createCategory("import_warning", "インポート警告", "supporting", latestImport.warning_count, [
    {
      id: `import-${latestImport.id}`,
      title: latestImport.source_filename,
      description: "最新インポートに警告があります。",
      href: `/imports/${latestImport.id}`,
    },
  ]);
}

function compactCategories(categories: Array<HeaderAlertCategory | null>) {
  return categories.filter((category): category is HeaderAlertCategory => category !== null);
}

export function buildHeaderAlertCategories(
  fiscalYear: number,
  categories: AlertCategoryAmounts[],
  overdue: PlannedAlertRow[],
  yearEndRisk: YearEndRiskSummary,
  latestImport: LatestImport = null,
) {
  return {
    primary: compactCategories([
      buildBudgetOverrunCategory(categories, fiscalYear),
      buildReconciliationCategory(latestImport),
      buildOverdueCategory(overdue, fiscalYear),
      buildYearEndRiskCategory(yearEndRisk, fiscalYear),
    ]),
    supporting: compactCategories([buildImportWarningCategory(latestImport)]),
  };
}
