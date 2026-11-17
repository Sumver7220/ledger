import { randomUUID } from "node:crypto";
import { query } from "./db";

// 句中提到的分類、付款來源、對象若不存在，先直接寫入資料庫（後端 dsl.md 共通約定：自動建立參照資料）。

export async function ensureCategory(ledgerId: string, name: string, kind: "expense" | "income" = "expense"): Promise<string> {
  const [found] = await query<{ category_id: string }>(
    `SELECT category_id FROM categories WHERE ledger_id = $1 AND name = $2 AND kind = $3 ORDER BY created_at LIMIT 1`,
    [ledgerId, name, kind],
  );
  if (found) return found.category_id;
  const id = randomUUID();
  await query(
    `INSERT INTO categories (category_id, ledger_id, name, kind, version, created_at, updated_at) VALUES ($1, $2, $3, $4, 1, now(), now())`,
    [id, ledgerId, name, kind],
  );
  return id;
}

/** 名稱含「現金」者為現金，其餘為信用卡。 */
export async function ensurePaymentSource(ledgerId: string, name: string): Promise<string> {
  const [found] = await query<{ payment_source_id: string }>(
    `SELECT payment_source_id FROM payment_sources WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
    [ledgerId, name],
  );
  if (found) return found.payment_source_id;
  const id = randomUUID();
  await query(
    `INSERT INTO payment_sources (payment_source_id, ledger_id, name, source_type, version, created_at, updated_at) VALUES ($1, $2, $3, $4, 1, now(), now())`,
    [id, ledgerId, name, name.includes("現金") ? "cash" : "credit_card"],
  );
  return id;
}

/** 同名對象只有在 `another` 為 true（句子寫明「另一位」）時才建立第二位。 */
export async function ensureCounterparty(ledgerId: string, name: string, options: { another?: boolean } = {}): Promise<string> {
  if (!options.another) {
    const [found] = await query<{ counterparty_id: string }>(
      `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
      [ledgerId, name],
    );
    if (found) return found.counterparty_id;
  }
  const id = randomUUID();
  await query(
    `INSERT INTO counterparties (counterparty_id, ledger_id, name, created_at) VALUES ($1, $2, $3, clock_timestamp())`,
    [id, ledgerId, name],
  );
  return id;
}
