import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ModalShell } from "../../app/ModalShell";
import { apiGet, apiMutateJson } from "../../lib/api";
import { queryKeys } from "../../lib/queryKeys";
import { ClassificationCheckboxGroup } from "../classifications/ClassificationCheckboxGroup";
import type { ClassificationResponse } from "../classifications/classificationTypes";
import { normalizeClassifications } from "../classifications/classificationTypes";
import { FundCategorySelectFields } from "../forms/FundCategorySelectFields";
import { DateField, formatDateForDisplay, normalizeDateForApi } from "../forms/DateField";
import { FormFeedback } from "../forms/FormFeedback";
import { MonthField } from "../forms/MonthField";
import { parsePositiveAmountExpression } from "../forms/amountExpression";
import { useFundCategorySelection } from "./fundDetailDialogSupport";
import type { PlannedItem } from "./fundDetailTypes";

export type EditPlannedItemDialogProps = {
  fundId: number;
  fiscalYear: number;
  item: PlannedItem;
  onClose: () => void;
  onSaved: (destinationFundId?: number) => Promise<void>;
};

export function EditPlannedItemDialog({
  fundId,
  fiscalYear,
  item,
  onClose,
  onSaved,
}: EditPlannedItemDialogProps) {
  const [plannedDate, setPlannedDate] = useState(formatDateForDisplay(item.plannedDate));
  const [scheduledMonth, setScheduledMonth] = useState(item.scheduledMonth);
  const [description, setDescription] = useState(item.description);
  const [amount, setAmount] = useState(String(item.amount));
  const [notes, setNotes] = useState(item.notes);
  const [selectedAuxiliaryLabelIds, setSelectedAuxiliaryLabelIds] = useState<number[]>(
    item.auxiliaryLabels?.map((label) => label.id) ?? [],
  );
  const [blockingMessage, setBlockingMessage] = useState("");
  const [infoMessage, setInfoMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const { selectedFundId, selectedCategoryId, funds, categories, hasSelectedFund, onFundChange, onCategoryChange } = useFundCategorySelection({
    initialFundId: fundId,
    initialCategoryId: item.categoryId,
    initialCategoryCode: item.categoryCode,
    fiscalYear,
    enabled: true,
  });
  const { data: rawClassificationData } = useQuery({
    queryKey: queryKeys.classifications.all,
    queryFn: () => apiGet<ClassificationResponse>("/api/classifications"),
  });
  const classificationData = normalizeClassifications(rawClassificationData);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSubmitting(true);
    setBlockingMessage("");
    setInfoMessage("");
    setWarnings([]);

    let parsedAmount: number;
    try {
      parsedAmount = parsePositiveAmountExpression(amount, "金額");
    } catch (error) {
      setBlockingMessage(error instanceof Error ? error.message : "金額を確認してください。");
      setIsSubmitting(false);
      return;
    }

    try {
      const result = await apiMutateJson<{ warnings?: unknown }>(`/api/planned-items/${item.id}`, "PUT", {
          fundId: Number(selectedFundId),
          categoryId: Number(selectedCategoryId),
          plannedDate: normalizeDateForApi(plannedDate),
          scheduledMonth,
          description,
          amount: parsedAmount,
          notes,
          auxiliaryLabelIds: selectedAuxiliaryLabelIds,
      });

      if (!result.ok) {
        setBlockingMessage(result.error.message);
        return;
      }

      await onSaved(Number(selectedFundId));
      const nextWarnings = Array.isArray(result.data.warnings)
        ? result.data.warnings.filter((warning: unknown): warning is string => typeof warning === "string")
        : [];

      if (nextWarnings.length > 0) {
        setInfoMessage("予定を保存しました。警告を確認してください。");
        setWarnings(nextWarnings);
        return;
      }

      onClose();
    } catch {
      setBlockingMessage("予定を更新できませんでした。");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCancel() {
    setIsSubmitting(true);
    setBlockingMessage("");
    setInfoMessage("");
    setWarnings([]);

    try {
      const result = await apiMutateJson(`/api/planned-items/${item.id}/cancel`, "POST");

      if (!result.ok) {
        setBlockingMessage(result.error.message);
        return;
      }

      await onSaved();
      onClose();
    } catch {
      setBlockingMessage("予定を取り消せませんでした。");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDelete() {
    setIsSubmitting(true);
    setBlockingMessage("");
    setInfoMessage("");
    setWarnings([]);

    try {
      const result = await apiMutateJson(`/api/planned-items/${item.id}`, "DELETE");

      if (!result.ok) {
        setBlockingMessage(result.error.message);
        return;
      }

      await onSaved();
      onClose();
    } catch {
      setBlockingMessage("予定を削除できませんでした。");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <ModalShell
      ariaLabelledBy="edit-planned-item-dialog-title"
      canClose={!isSubmitting}
      onRequestClose={onClose}
    >
      <>
        <div className="budget-modal-header">
          <div>
            <h3 id="edit-planned-item-dialog-title">予定を編集</h3>
            <p className="budget-modal-description">{item.description}</p>
          </div>
        </div>

        <form className="budget-entry-form" onSubmit={handleSubmit}>
          <FundCategorySelectFields
            categories={categories}
            categoryId={selectedCategoryId}
            fundId={selectedFundId}
            funds={funds}
            hasSelectedFund={hasSelectedFund}
            onCategoryChange={onCategoryChange}
            onFundChange={onFundChange}
          />
          <DateField
            buttonAriaLabel="立案日カレンダーを開く"
            calendarAriaLabel="立案日カレンダー"
            label="立案日"
            name="plannedDate"
            onChange={setPlannedDate}
            textAriaLabel="立案日"
            value={plannedDate}
          />
          <MonthField
            buttonAriaLabel="執行予定月カレンダーを開く"
            calendarAriaLabel="執行予定月カレンダー"
            label="執行予定月"
            name="scheduledMonth"
            onChange={setScheduledMonth}
            textAriaLabel="執行予定月"
            value={scheduledMonth}
          />
          <label className="budget-entry-field">
            <span>内容</span>
            <input
              aria-label="内容"
              name="description"
              onChange={(event) => setDescription(event.target.value)}
              value={description}
            />
          </label>
          <label className="budget-entry-field">
            <span>金額（未精算残額）</span>
            <input
              aria-label="金額"
              data-direct-number-input="true"
              name="amount"
              onChange={(event) => setAmount(event.target.value)}
              type="text"
              inputMode="decimal"
              value={amount}
            />
          </label>
          <label className="budget-entry-field">
            <span>メモ</span>
            <textarea
              aria-label="メモ"
              name="notes"
              onChange={(event) => setNotes(event.target.value)}
              rows={4}
              value={notes}
            />
          </label>
          <ClassificationCheckboxGroup
            title="補助ラベル"
            options={classificationData.auxiliaryLabels}
            selectedIds={selectedAuxiliaryLabelIds}
            onChange={setSelectedAuxiliaryLabelIds}
          />
          <p className="budget-modal-copy">取消は予定額を集計から外して履歴に残します。削除はこの予定を履歴からも消します。</p>
          <div className="budget-modal-actions budget-modal-actions-between">
            <div className="budget-modal-actions">
              <button
                type="button"
                className="detail-action-button detail-action-button-danger"
                disabled={isSubmitting}
                onClick={handleCancel}
              >
                取消
              </button>
              <button
                type="button"
                className="detail-action-button detail-action-button-danger"
                disabled={isSubmitting}
                onClick={handleDelete}
              >
                削除
              </button>
            </div>
            <div className="budget-modal-actions">
              <button type="button" className="budget-modal-secondary" onClick={onClose}>
                閉じる
              </button>
              <button className="budget-entry-submit" disabled={isSubmitting} type="submit">
                {isSubmitting ? "保存中..." : "更新を保存"}
              </button>
            </div>
          </div>
        </form>

        <FormFeedback
          blockingMessage={blockingMessage}
          infoMessage={infoMessage}
          warnings={warnings}
        />
      </>
    </ModalShell>
  );
}
