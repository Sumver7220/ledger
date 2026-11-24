import type { DomainError, ErrorCode } from "@/domain/errors";

export type ErrorOverride = { status?: number; code?: string; message?: string };
type ErrorDefinition = { status: number; code?: string; message: string };

// 內部錯誤代碼對應到 API 回應；code 省略時對外代碼與內部相同。
const errors: Record<ErrorCode, ErrorDefinition> = {
  AMOUNT_BELOW_REFUNDED: { status: 409, message: "金額不可小於累計退款" },
  AMOUNT_BELOW_REPAID: { status: 409, message: "金額不可小於已歸還金額" },
  AMOUNT_MISMATCH: { status: 422, message: "金額不符" },
  BATCH_ALREADY_CONFIRMED: { status: 409, message: "批次已確認，不可修改對應" },
  BATCH_NOT_CONFIRMED: { status: 409, message: "批次尚未確認" },
  CATEGORY_UNAVAILABLE: { status: 422, message: "分類不可用" },
  COUNTERPARTY_NOT_FOUND: { status: 422, message: "找不到代墊對象" },
  EXCEEDS_REFUNDABLE: { status: 422, message: "超過可退款金額" },
  HAS_REFUNDS: { status: 409, message: "已有退款，請先處理退款" },
  IMPORT_BATCH_NOT_FOUND: { status: 404, message: "批次不存在" },
  IMPORT_ROW_NOT_FOUND: { status: 404, message: "帳單列不存在" },
  KIND_CHANGE_BLOCKED: { status: 409, message: "此紀錄已有關聯，不可改變收支類型" },
  LAST_PERIOD_ADJUSTMENT_UNAVAILABLE: { status: 409, code: "LAST_PERIOD_POSTED", message: "最後一期已入帳，無法吸收差額" },
  LAST_PERIOD_INSUFFICIENT: { status: 422, message: "調整後最後一期金額不足" },
  LAST_PERIOD_POSTED: { status: 409, message: "最後一期已入帳，無法吸收差額" },
  LINK_REQUIRES_EXPENSE: { status: 422, message: "只能連結支出" },
  MERCHANT_NOT_SUPPORTED: { status: 422, code: "VALIDATION_FAILED", message: "輸入格式不正確" },
  NOT_SPLIT_PAYMENT: { status: 409, code: "SPLIT_PAYMENT_REQUIRES_GROUP_EDIT", message: "此紀錄不是代墊付款" },
  PARTNER_ALREADY_PAIRED: { status: 409, message: "已經和其他人互相查看帳本" },
  PARTNER_CODE_INVALID: { status: 422, message: "邀請碼不正確或已失效" },
  PARTNER_CODE_SELF: { status: 422, message: "不能使用自己的邀請碼" },
  PARTNER_NOT_PAIRED: { status: 409, message: "目前沒有互相查看的對象" },
  PAYMENT_SOURCE_MISMATCH: { status: 422, message: "付款來源不符" },
  PERIOD_ALREADY_POSTED: { status: 409, message: "本期已入帳" },
  PERIOD_ALREADY_SKIPPED: { status: 409, message: "本期已略過" },
  PLAN_DATES_REQUIRED: { status: 422, message: "請至少選一個扣款日期" },
  PLAN_DATE_DUPLICATE: { status: 422, message: "扣款日期重複" },
  PLAN_SCHEDULE_CONFLICT: { status: 409, message: "扣款方式只能選一種" },
  PLAN_DATE_PROCESSED: { status: 409, message: "已處理的日期不能拿掉" },
  PERIOD_NOT_FOUND: { status: 404, message: "找不到這一期" },
  PERIOD_OUT_OF_PLAN_RANGE: { status: 409, message: "該期不在計畫有效期間" },
  PLAN_NOT_FOUND: { status: 404, message: "計畫不存在" },
  PLAN_STATUS_TRANSITION_INVALID: { status: 409, message: "計畫狀態不允許此操作" },
  POSTED_PERIOD_AMOUNT_LOCKED: { status: 409, message: "已入帳的期數不可改金額" },
  PROTOTYPE_IMPORT_WRITE_FAILED: { status: 503, code: "SERVICE_UNAVAILABLE", message: "暫時無法保存，請稍後重試" },
  RECORD_NOT_FOUND: { status: 404, message: "紀錄不存在" },
  REFUND_ALLOCATION_DEBT_INVALID: { status: 422, message: "退款分配必須指向此筆代墊付款的對象" },
  REFUND_ALLOCATION_EXCEEDS_SHARE: { status: 422, message: "分配超過該分攤額" },
  REFUND_ALLOCATION_MISMATCH: { status: 422, message: "退款分配合計不等於退款金額" },
  REFUND_NOT_FOUND: { status: 404, message: "退款不存在" },
  REFUND_NOT_SUPPORTED_FOR_PAID_BY_OTHER: { status: 422, message: "他人代付的消費暫不支援退款" },
  REFUND_ONLY_FOR_EXPENSE: { status: 422, message: "只能對支出退款" },
  REFUND_TARGET_UNSUPPORTED: { status: 422, message: "退款目標目前不支援此退款分配" },
  RELATED_DEBT_HAS_SETTLEMENTS: { status: 409, message: "往來已有結清紀錄" },
  REQUIRED_FIELD_MISSING: { status: 422, message: "請選擇分類" },
  ROW_ALREADY_PROCESSED: { status: 409, message: "此列已處理" },
  ROW_NOT_PROCESSED: { status: 409, message: "此列還沒處理，不需要復原" },
  ROW_NOT_CHARGE: { status: 409, message: "此列不是待處理消費" },
  ROW_NOT_REFUND_PENDING: { status: 409, code: "ROW_NOT_PENDING_REFUND", message: "此列不是待處理退款" },
  ROW_UNPROCESSABLE: { status: 409, message: "帳單列無法補記" },
  SERVICE_UNAVAILABLE: { status: 503, message: "暫時無法保存，請稍後重試" },
  SHARE_BELOW_SETTLED: { status: 409, message: "分攤額不可小於已結清金額" },
  SPLIT_PAYMENT_REQUIRES_GROUP_EDIT: { status: 422, message: "請整組修改代墊付款" },
  SPLIT_SHARE_AMOUNT_INVALID: { status: 422, message: "分攤金額不正確" },
  STATEMENT_COLUMNS_MISSING: { status: 422, message: "缺少必要欄位" },
  TRANSACTION_ALREADY_LINKED_TO_PERIOD: { status: 409, message: "此交易已連到其他期" },
  TRANSACTION_ALREADY_RECONCILED: { status: 409, message: "此交易已對帳" },
  VERSION_CONFLICT: { status: 409, message: "資料已被其他入口更新" },
};

export function errorResponse(error: DomainError, override?: ErrorOverride): Response {
  const definition = { ...errors[error.code], ...override };
  return Response.json(
    { error: { code: definition.code ?? error.code, message: definition.message, ...(error.details ? { details: error.details } : {}) } },
    { status: definition.status },
  );
}
