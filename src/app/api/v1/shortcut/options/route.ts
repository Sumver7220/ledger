import { withShortcutToken } from "@/features/shortcut/server/with-shortcut-token";
import { getShortcutOptions } from "@/features/shortcut/server/shortcut-entries";

// 捷徑手動記帳的選單；只接受設定碼。
export const GET = withShortcutToken(async (_request, { ledger }) => Response.json(await getShortcutOptions(ledger)));
