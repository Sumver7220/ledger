import { useRef } from "react";

export const CONNECTION_LOST_MESSAGE = "連線失敗，這筆可能還沒存。內容都還在，再按一次儲存不會重複記帳。";

// 回應遺失時資料可能已存進去：內容沒變就沿用同一把鍵，重試才不會記成兩筆。
// 成功後要呼叫 clear()，之後再送相同內容才算新的一筆（例如同金額再結清一次）。
export function useIdempotencyKey() {
  const current = useRef<{ key: string; content: string } | null>(null);
  return {
    keyFor(content: string) {
      if (current.current?.content !== content) current.current = { key: crypto.randomUUID(), content };
      return current.current.key;
    },
    clear() {
      current.current = null;
    },
  };
}
