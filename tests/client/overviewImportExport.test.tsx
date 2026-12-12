import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { queryKeys } from "../../src/lib/queryKeys";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildOverviewResponse, fetchMock, renderAppRoute, resetOverviewTestState } from "./overviewTestUtils";

function formatExpectedLocalDateTime(value: string) {
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

describe("Overview import/export", () => {
  beforeEach(() => {
    resetOverviewTestState();
  });

  afterEach(() => {
    cleanup();
  });

  it("opens the workbook import dialog, previews counts and warnings, then imports the workbook", async () => {
    const user = userEvent.setup();

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/overview") && method === "GET") {
        return {
          ok: true,
          json: async () => buildOverviewResponse({ funds: [] }),
        };
      }

      if (url === "/api/imports/workbook/preview" && method === "POST") {
        return {
          ok: true,
          json: async () => ({
            source_filename: "budget2026.xlsx",
            replace: true,
            counts: {
              funds: 1,
              categories: 1,
              budget_lines: 1,
              planned_items: 1,
              actual_entries: 1,
              warnings: 1,
            },
            warnings: [
              {
                code: "negative_planned_adjustment",
                sheet_name: "planned_items",
                row_number: 7,
                message: "negative planned adjustment is treated as a warning",
              },
            ],
          }),
        };
      }

      if (url === "/api/imports/workbook" && method === "POST") {
        return {
          ok: true,
          json: async () => ({
            source_filename: "budget2026.xlsx",
            workbook_path: "/tmp/test-routes.db.uploads/2026-04-21-budget2026.xlsx",
            import_id: 7,
            mode: "replace",
            counts: {
              funds: 1,
              categories: 1,
              budget_lines: 1,
              planned_items: 1,
              actual_entries: 1,
              warnings: 1,
            },
            warning_count_by_code: {
              negative_planned_adjustment: 1,
            },
          }),
        };
      }

      throw new Error(`Unhandled request: ${method} ${url}`);
    });

    const { queryClient } = renderAppRoute("/");
    queryClient.setQueryData(queryKeys.fund.detail(1), { fund: { id: 1, name: "取込前の予算" } });

    await screen.findByText("まだインポート実行なし");
    await user.click(within(screen.getByRole("navigation", { name: "メインナビゲーション" })).getByRole("button", { name: "インポート" }));

    const dialog = await screen.findByRole("dialog", { name: "workbook をインポート" });
    const workbookFile = new File(["dummy workbook"], "budget2026.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    await user.upload(within(dialog).getByLabelText(".xlsx ファイル"), workbookFile);
    await user.click(within(dialog).getByRole("button", { name: "プレビュー" }));

    expect(await within(dialog).findByText("budget2026.xlsx")).toBeInTheDocument();
    expect(within(dialog).getByText("予算 1 / 費目 1 / 予算行 1 / 予定 1 / 実績 1")).toBeInTheDocument();
    expect(within(dialog).getByText("警告 1件")).toBeInTheDocument();
    expect(
      within(dialog).getByText(/planned_items.*7行目/),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "既存データを置換して取り込む" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "workbook をインポート" })).not.toBeInTheDocument();
    });
    expect(screen.getByText("workbook を取り込みました: budget2026.xlsx")).toBeInTheDocument();
    expect(queryClient.getQueryData(queryKeys.fund.detail(1))).toBeUndefined();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/imports/workbook/preview",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "x-workbook-filename": "budget2026.xlsx",
        }),
        body: workbookFile,
      }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/imports/workbook",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "x-workbook-filename": "budget2026.xlsx",
        }),
        body: workbookFile,
      }),
    );
  });

  it("opens the workbook export dialog, shows the preview summary, and saves", async () => {
    const user = userEvent.setup();

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/overview") && method === "GET") {
        return {
          ok: true,
          json: async () => buildOverviewResponse(),
        };
      }

      if (url === "/api/exports/workbook/preview" && method === "GET") {
        return {
          ok: true,
          json: async () => ({
            available: true,
            workbook_path: "/tmp/budget2026.xlsx",
            source_filename: "budget2026.xlsx",
            imported_at: "2026-04-20T15:00:00.000Z",
            changes: {
              funds: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
              categories: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
              budget_lines: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
              planned_items: {
                added: 1,
                updated: 1,
                removed: 0,
                rows: [
                  {
                    action: "updated",
                    key: "basic-research-equipment-20261001-001",
                    label: "計算サーバ購入",
                    fields: ["amount", "notes"],
                  },
                ],
                more_count: 0,
              },
              actual_entries: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
            },
          }),
        };
      }

      if (url === "/api/exports/workbook" && method === "POST") {
        return {
          ok: true,
          json: async () => ({
            available: true,
            workbook_path: "/tmp/budget2026.xlsx",
            exported_at: "2026-04-22T08:20:00.000Z",
            source_filename: "budget2026.xlsx",
            imported_at: "2026-04-20T15:00:00.000Z",
            changes: {
              funds: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
              categories: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
              budget_lines: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
              planned_items: { added: 1, updated: 1, removed: 0, rows: [], more_count: 0 },
              actual_entries: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
            },
          }),
        };
      }

      throw new Error(`Unhandled request: ${method} ${url}`);
    });

    renderAppRoute("/");

    await screen.findByRole("link", { name: /基盤研究費/i });
    await user.click(screen.getByRole("button", { name: "エクスポート" }));

    const dialog = await screen.findByRole("dialog", { name: "取込済みExcelを上書き保存" });
    expect(within(dialog).getByText("/tmp/budget2026.xlsx")).toBeInTheDocument();
    expect(within(dialog).getByText("予定")).toBeInTheDocument();
    const diffTable = within(dialog).getByRole("table", { name: "Excel差分" });
    expect(within(diffTable).getByRole("rowheader", { name: "予定" }).closest("tr")).toHaveTextContent("予定110");
    await user.click(within(dialog).getByText("予定の変更内容"));
    expect(within(dialog).getByText("更新 計算サーバ購入 (金額, メモ)")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "上書き保存" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "取込済みExcelを上書き保存" })).not.toBeInTheDocument();
    });
    const latestImportSection = screen.getByLabelText("直近インポート");
    const latestExportStatus = within(latestImportSection).getByRole("status");
    const latestExportRow = latestExportStatus.parentElement;
    expect(latestExportRow).not.toBeNull();
    expect(within(latestExportRow as HTMLElement).getByText("/tmp/budget2026.xlsx")).toBeInTheDocument();
    expect(within(latestExportRow as HTMLElement).getByText(formatExpectedLocalDateTime("2026-04-22T08:20:00.000Z"))).toBeInTheDocument();
  });

  it("shows the preview reason and disables save when workbook export is unavailable", async () => {
    const user = userEvent.setup();

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/overview") && method === "GET") {
        return {
          ok: true,
          json: async () => buildOverviewResponse({ funds: [] }),
        };
      }

      if (url === "/api/exports/workbook/preview" && method === "GET") {
        return {
          ok: true,
          json: async () => ({
            available: false,
            workbook_path: "/tmp/budget2026.xlsx",
            source_filename: "budget2026.xlsx",
            imported_at: "2026-04-20T15:00:00.000Z",
            reason: "元の workbook ファイルが見つかりません。",
            changes: {
              funds: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
              categories: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
              budget_lines: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
              planned_items: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
              actual_entries: { added: 0, updated: 0, removed: 0, rows: [], more_count: 0 },
            },
          }),
        };
      }

      throw new Error(`Unhandled request: ${method} ${url}`);
    });

    renderAppRoute("/");

    await screen.findByText("まだインポート実行なし");
    await user.click(screen.getByRole("button", { name: "エクスポート" }));

    const dialog = await screen.findByRole("dialog", { name: "取込済みExcelを上書き保存" });
    expect(within(dialog).getByText("元の workbook ファイルが見つかりません。")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "上書き保存" })).toBeDisabled();
  });
});
