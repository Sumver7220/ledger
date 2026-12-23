import type { Schemas } from "@/contracts";

export type Category = Schemas["Category"];
export type PaymentSource = Schemas["PaymentSource"];
export type Period = Schemas["PlanPeriodItem"];
export type Plan = Schemas["Plan"];
export type Board = Schemas["PlansBoard"];
export type PostedPeriod = Period & { postingMethod: string | null; transactionId: string | null; transactionAmount: number | null };
