import { formatTokyoMonthKey } from "../lib/calendar";
import { formatYen } from "../lib/format";
import { parsePositiveInt } from "./queryParams";

export type SearchTab = "all" | "overdue" | "unsettled" | "unlinked";
export type SearchEntryType = "planned" | "actual";

export type SearchOptions = {
  fiscalYear?: number;
  tab?: SearchTab;
  keyword?: string;
  fundId?: number;
  categoryId?: number;
  auxiliaryLabelId?: number;
  entryType?: SearchEntryType;
  monthFrom?: string;
  monthTo?: string;
  today?: Date;
};

export type SearchAuxiliaryLabel = {
  id: number;
  kind: "auxiliary";
  name: string;
  color: string;
};

export type SearchRow = {
  id: number;
  type: SearchEntryType;
  fundId: number;
  fundName: string;
  categoryId: number;
  categoryName: string;
  date: string;
  month: string;
  description: string;
  notes: string;
  amount: number;
  remainingAmount: number | null;
  status: "planned" | "completed" | "cancelled" | "linked" | "unlinked";
  auxiliaryLabels: Array<SearchAuxiliaryLabel & { inherited: boolean }>;
};

export type SearchResponse = {
  availableFiscalYears: number[];
  selectedFiscalYear: number | null;
  filters: {
    funds: Array<{ id: number; name: string }>;
    categories: Array<{ id: number; fundId: number; name: string }>;
    auxiliaryLabels: SearchAuxiliaryLabel[];
  };
  counts: Record<SearchTab, number>;
  resultLimit: number;
  totalResultCount: number;
  results: Array<Omit<SearchRow, "status"> & { statusLabel: string; detailHref: string }>;
};

const RESULT_LIMIT = 200;

export function parseSearchTab(value: unknown) {
  return value === "overdue" || value === "unsettled" || value === "unlinked" ? value : "all";
}

export function parseEntryType(value: unknown) {
  return value === "planned" || value === "actual" ? value : undefined;
}

function parseMonth(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}$/.test(value) ? value : undefined;
}

export function parseSearchQuery(get: (key: string) => unknown): SearchOptions {
  const keyword = get("keyword");
  return {
    fiscalYear: parsePositiveInt(get("year")),
    tab: parseSearchTab(get("tab")),
    keyword: typeof keyword === "string" && keyword.trim() ? keyword : undefined,
    fundId: parsePositiveInt(get("fundId")),
    categoryId: parsePositiveInt(get("categoryId")),
    auxiliaryLabelId: parsePositiveInt(get("auxiliaryLabelId")),
    entryType: parseEntryType(get("entryType")),
    monthFrom: parseMonth(get("monthFrom")),
    monthTo: parseMonth(get("monthTo")),
  };
}

function compareResults(a: SearchRow, b: SearchRow) {
  return b.month.localeCompare(a.month) || b.date.localeCompare(a.date)
    || (a.type === b.type ? a.id - b.id : a.type === "planned" ? -1 : 1);
}

function statusLabel(status: SearchRow["status"], amount: number | null) {
  switch (status) {
    case "completed": return "完了";
    case "cancelled": return "取消";
    case "linked": return "連携済み";
    case "unlinked": return "未連携";
    case "planned": return `未精算 ${formatYen(amount ?? 0)}`;
  }
}

export function buildSearchResults(
  rows: SearchRow[],
  fiscalYear: number | null,
  options: SearchOptions,
) {
  const month = formatTokyoMonthKey(options.today ?? new Date());
  const tab = options.tab ?? "all";
  const keyword = options.keyword?.trim().toLocaleLowerCase();
  const counts = { all: 0, overdue: 0, unsettled: 0, unlinked: 0 };
  const selected: SearchRow[] = [];

  for (const row of rows) {
    const unsettled = row.status === "planned" && (row.remainingAmount ?? 0) > 0;
    if (row.type === "planned" && row.status !== "completed" && !unsettled) continue;
    if (options.fundId !== undefined && row.fundId !== options.fundId) continue;
    if (options.categoryId !== undefined && row.categoryId !== options.categoryId) continue;
    if (options.entryType !== undefined && row.type !== options.entryType) continue;
    if (options.monthFrom !== undefined && row.month < options.monthFrom) continue;
    if (options.monthTo !== undefined && row.month > options.monthTo) continue;
    if (options.auxiliaryLabelId !== undefined && !row.auxiliaryLabels.some((label) => label.id === options.auxiliaryLabelId)) continue;
    if (keyword && !`${row.description} ${row.notes} ${row.fundName} ${row.categoryName}`.toLocaleLowerCase().includes(keyword)) continue;

    const matches = { all: true, overdue: unsettled && row.month < month, unsettled, unlinked: row.status === "unlinked" };
    counts.all++;
    if (matches.unsettled) counts.unsettled++;
    if (matches.overdue) counts.overdue++;
    if (matches.unlinked) counts.unlinked++;
    if (matches[tab]) selected.push(row);
  }

  return {
    counts,
    resultLimit: RESULT_LIMIT,
    totalResultCount: selected.length,
    results: selected.sort(compareResults).slice(0, RESULT_LIMIT).map(({ status, ...row }) => ({
      ...row,
      statusLabel: statusLabel(status, row.remainingAmount),
      detailHref: `/funds/${row.fundId}?year=${fiscalYear}&focus=${row.type}-${row.id}`,
    })),
  };
}
