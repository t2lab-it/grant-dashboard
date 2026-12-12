import { isFiscalYearMonth, isMonthKey } from "./monthlySummary";
import type { ApiErrorResponse } from "./apiError";

export function parsePositiveInt(value: unknown) {
  if (typeof value !== "string") return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function parseMonthlySummaryQuery(year: unknown, month: unknown):
  | { fiscalYear: number; month: string }
  | { error: ApiErrorResponse } {
  const fiscalYear = parsePositiveInt(year);
  if (fiscalYear === undefined) {
    return { error: { code: "invalid_fiscal_year", message: "年度を正の整数で指定してください。" } };
  }
  if (typeof month !== "string" || !isMonthKey(month)) {
    return { error: { code: "invalid_month", message: "月を YYYY-MM 形式で指定してください。" } };
  }
  if (!isFiscalYearMonth(fiscalYear, month)) {
    return { error: { code: "month_outside_fiscal_year", message: "指定した月は年度の範囲外です。" } };
  }
  return { fiscalYear, month };
}
