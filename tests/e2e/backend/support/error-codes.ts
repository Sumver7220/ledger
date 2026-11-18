// ErrorCode 表（specs/truth/contracts/components/schemas/shared.yaml#/ErrorCode）的業務原文 → code。
// 供後端 Then「這次操作被拒絕，錯誤是 "{錯誤}"」由原文反查錯誤碼；原文中的數值以 pattern 承接。

const ERROR_CODE_BY_MESSAGE: Record<string, string> = {
  請先登入: "UNAUTHENTICATED",
  捷徑設定碼無效或已撤銷: "SHORTCUT_TOKEN_INVALID",
  捷徑設定碼不存在: "SHORTCUT_TOKEN_NOT_FOUND",
  "已連結的捷徑太多，請先撤銷不用的": "SHORTCUT_TOKEN_LIMIT",
  外幣消費請到網站手動記帳: "FOREIGN_CURRENCY",
  邀請碼不正確或已失效: "PARTNER_CODE_INVALID",
  不能使用自己的邀請碼: "PARTNER_CODE_SELF",
  已經和其他人互相查看帳本: "PARTNER_ALREADY_PAIRED",
  目前沒有互相查看的對象: "PARTNER_NOT_PAIRED",
  對方的帳本只能查看: "READ_ONLY_LEDGER",
  無權存取此資料: "ACCESS_DENIED",
  未指定目標紀錄: "TARGET_REQUIRED",
  "缺少版本資訊，請重新載入": "PRECONDITION_REQUIRED",
  資料已被其他入口更新: "VERSION_CONFLICT",
  同一請求識別已用於不同內容: "IDEMPOTENCY_CONFLICT",
  "暫時無法保存，請稍後重試": "SERVICE_UNAVAILABLE",
  輸入格式不正確: "VALIDATION_FAILED",
  缺少必填欄位: "REQUIRED_FIELD_MISSING",
  "金額需為大於 0 的整數元": "AMOUNT_INVALID",
  月份不正確: "MONTH_INVALID",
  篩選條件不正確: "FILTER_INVALID",
  統計範圍不正確: "RANGE_INVALID",
  紀錄不存在: "RECORD_NOT_FOUND",
  往來不存在: "DEBT_NOT_FOUND",
  結清紀錄不存在: "SETTLEMENT_NOT_FOUND",
  退款不存在: "REFUND_NOT_FOUND",
  分類不存在: "CATEGORY_NOT_FOUND",
  付款來源不存在: "PAYMENT_SOURCE_NOT_FOUND",
  對象不存在: "COUNTERPARTY_NOT_FOUND",
  計畫不存在: "PLAN_NOT_FOUND",
  該期不存在: "PERIOD_NOT_FOUND",
  批次不存在: "IMPORT_BATCH_NOT_FOUND",
  帳單列不存在: "IMPORT_ROW_NOT_FOUND",
  匯入作業不存在: "DATA_IMPORT_NOT_FOUND",
  預設值不可用: "DEFAULTS_UNAVAILABLE",
  缺少分類名稱或類型: "CATEGORY_NAME_OR_KIND_REQUIRED",
  分類不存在或已封存: "CATEGORY_ALREADY_ARCHIVED",
  分類沒有封存: "CATEGORY_NOT_ARCHIVED",
  "只能加在使用中、同類型的大類底下": "CATEGORY_PARENT_INVALID",
  "所屬的大類已封存，請先恢復大類": "CATEGORY_PARENT_ARCHIVED",
  付款來源沒有封存: "PAYMENT_SOURCE_NOT_ARCHIVED",
  分類不可用: "CATEGORY_UNAVAILABLE",
  缺少付款來源名稱: "PAYMENT_SOURCE_NAME_REQUIRED",
  付款來源不可用: "PAYMENT_SOURCE_UNAVAILABLE",
  "此紀錄已有關聯，不可改變收支類型": "KIND_CHANGE_BLOCKED",
  金額不可小於累計退款: "AMOUNT_BELOW_REFUNDED",
  金額不可小於已歸還金額: "AMOUNT_BELOW_REPAID",
  請整組修改代墊付款: "SPLIT_PAYMENT_REQUIRES_GROUP_EDIT",
  "已有退款，請先處理退款": "HAS_REFUNDS",
  往來已有結清紀錄: "RELATED_DEBT_HAS_SETTLEMENTS",
  至少需一位代墊對象: "SPLIT_SHARE_REQUIRED",
  分攤金額不正確: "SPLIT_SHARE_AMOUNT_INVALID",
  分攤合計不等於付款合計: "SPLIT_TOTAL_MISMATCH",
  分攤額不可小於已結清金額: "SHARE_BELOW_SETTLED",
  缺少代付對象: "PAYER_REQUIRED",
  缺少對象或方向: "COUNTERPARTY_OR_DIRECTION_REQUIRED",
  請由原付款修改: "DEBT_MANAGED_BY_SOURCE",
  原始金額不可小於已結清金額: "PRINCIPAL_BELOW_SETTLED",
  "已有結清紀錄，不可刪除": "DEBT_DELETE_BLOCKED_BY_SETTLEMENTS",
  只能對支出退款: "REFUND_ONLY_FOR_EXPENSE",
  他人代付的消費暫不支援退款: "REFUND_NOT_SUPPORTED_FOR_PAID_BY_OTHER",
  超過可退款金額: "EXCEEDS_REFUNDABLE",
  退款分配合計不等於退款金額: "REFUND_ALLOCATION_MISMATCH",
  分配超過該分攤額: "REFUND_ALLOCATION_EXCEEDS_SHARE",
  金額不正確: "BUDGET_AMOUNT_INVALID",
  上月沒有可複製的預算: "NO_PREVIOUS_BUDGET",
  該月份已有預算設定: "BUDGET_ALREADY_EXISTS",
  扣款日不正確: "DAY_OF_MONTH_INVALID",
  期數不正確: "PERIOD_COUNT_INVALID",
  各期合計不等於總金額: "INSTALLMENT_SUM_MISMATCH",
  已處理期數超過總期數: "PROCESSED_EXCEEDS_TOTAL",
  請選擇是否補建歷史交易: "BACKFILL_CHOICE_REQUIRED",
  計畫狀態不允許此操作: "PLAN_STATUS_TRANSITION_INVALID",
  已入帳的期數不可改金額: "POSTED_PERIOD_AMOUNT_LOCKED",
  "最後一期已入帳，無法吸收差額": "LAST_PERIOD_POSTED",
  調整後最後一期金額不足: "LAST_PERIOD_INSUFFICIENT",
  本期已入帳: "PERIOD_ALREADY_POSTED",
  本期已略過: "PERIOD_ALREADY_SKIPPED",
  該期不在計畫有效期間: "PERIOD_OUT_OF_PLAN_RANGE",
  只能連結支出: "LINK_REQUIRES_EXPENSE",
  此交易已連到其他期: "TRANSACTION_ALREADY_LINKED_TO_PERIOD",
  無法讀取檔案: "FILE_UNREADABLE",
  缺少必要欄位: "STATEMENT_COLUMNS_MISSING",
  批次已確認: "BATCH_ALREADY_CONFIRMED",
  "批次已確認，不可修改對應": "BATCH_ALREADY_CONFIRMED",
  批次尚未確認: "BATCH_NOT_CONFIRMED",
  此列已處理: "ROW_ALREADY_PROCESSED",
  "此列還沒處理，不需要復原": "ROW_NOT_PROCESSED",
  付款來源不符: "PAYMENT_SOURCE_MISMATCH",
  金額不符: "AMOUNT_MISMATCH",
  此交易已對帳: "TRANSACTION_ALREADY_RECONCILED",
  此列不是待處理退款: "ROW_NOT_PENDING_REFUND",
  備份內容損壞: "BACKUP_INVALID",
  匯入作業已結束: "DATA_IMPORT_CLOSED",
  請選擇預算套用月份: "BUDGET_MONTH_CHOICE_REQUIRED",
  請確認固定與分期的進度: "PLAN_PROGRESS_CHOICE_REQUIRED",
  此批資料已匯入: "DATA_ALREADY_IMPORTED",
};

/** 原文含數值的錯誤（比對前已去千分位）。 */
const ERROR_CODE_PATTERNS: Array<[RegExp, string]> = [[/^超過剩餘金額（剩餘 -?[\d,]+）$/, "EXCEEDS_REMAINING"]];

/** 去掉數字中的千分位逗號：`剩餘 1,500` → `剩餘 1500`（全形「，」不受影響）。 */
export function stripThousands(text: string): string {
  return text.replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
}

/** 由 ErrorCode 表的業務原文反查錯誤碼；表中沒有該原文時丟錯，避免 feature 寫錯原文卻默默通過。 */
export function errorCodeForMessage(message: string): string {
  const normalized = stripThousands(message.trim());
  const exact = ERROR_CODE_BY_MESSAGE[normalized];
  if (exact) return exact;
  for (const [pattern, code] of ERROR_CODE_PATTERNS) {
    if (pattern.test(normalized)) return code;
  }
  throw new Error(`ErrorCode 表中沒有此業務原文：${message}`);
}
