"use client";

import { Button } from "@mantine/core";

export function RecordsPager({ label, page, count, hasNext, busy, onPrevious, onNext, onFirst }: {
  label: string; page: number; count: number; hasNext: boolean; busy: boolean;
  onPrevious: () => void; onNext: () => void; onFirst: () => void;
}) {
  if (count <= 50 && page === 0) return null;
  return <nav className="records-pagination" aria-label={label}>
    <span role="status">第 {page + 1} 頁・每頁最多 50 筆</span>
    <div><Button variant="default" disabled={busy || page === 0} onClick={onPrevious}>上一頁</Button>
      <Button variant="default" disabled={busy || !hasNext} onClick={onNext}>下一頁</Button>
      {page > 0 && <Button variant="subtle" disabled={busy} onClick={onFirst}>回第一頁</Button>}</div>
  </nav>;
}
