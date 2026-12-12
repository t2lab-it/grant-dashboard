const summaries = ["financial-summary"] as const;
const fund = (fundId: number | null) => ["fund", fundId] as const;

export const queryKeys = {
  summaries,
  overview: {
    detail: (year?: number) => [...summaries, "overview", year ?? "auto"] as const,
    monthlySummary: (year: number, month: string) => [...summaries, "monthly-summary", year, month] as const,
  },
  fiscalYearComparison: { all: [...summaries, "fiscal-year-comparison"] as const },
  headerAlerts: (year: number | null) => [...summaries, "header-alerts", year] as const,
  search: (path: string) => [...summaries, "search", path] as const,
  fund: {
    detail: fund,
    categoryOptions: (fundId: number | null) => [...fund(fundId), "category-options"] as const,
  },
  classifications: { all: ["classifications"] as const },
};
