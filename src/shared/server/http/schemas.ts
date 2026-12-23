import { z } from "zod";
import { MAX_AMOUNT } from "@/shared/domain/amount";
import { PAYMENT_METHODS } from "@/shared/domain/display-order";

// 各端點共用的欄位規定，對應契約的 Amount、NonNegativeAmount 與 PaymentMethod。
export const amountSchema = z.number().int().min(1).max(MAX_AMOUNT);
export const amountOrZeroSchema = z.number().int().min(0).max(MAX_AMOUNT);
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);
