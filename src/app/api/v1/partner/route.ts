import { withLedger } from "@/shared/server/access/with-ledger";
import { getPartnerStatus, unpairPartner } from "@/features/partners/server/partners";

// 互相查看屬於帳號；沿用 withLedger 只是為了共用登入檢查與錯誤轉換。
export const GET = withLedger(async (_request, { user }) => Response.json(await getPartnerStatus(user.id)));

export const DELETE = withLedger(async (_request, { user }) => Response.json(await unpairPartner(user.id)));
