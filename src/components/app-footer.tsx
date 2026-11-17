"use client";

import { createContext, useContext, useEffect, useState } from "react";

// 頁尾放整頁的口徑說明。沒有專屬說明的頁面顯示全站通用的那一句。
const DEFAULT_NOTE = "金額皆為新台幣；日期與月份依台北時間計算。";
const PageNoteContext = createContext<(note: string | null) => void>(() => {});

export function AppFrame({ children }: { children: React.ReactNode }) {
  const [note, setNote] = useState<string | null>(null);
  return <PageNoteContext.Provider value={setNote}>
    {children}
    <footer className="app-footer"><p>{note ?? DEFAULT_NOTE}</p></footer>
  </PageNoteContext.Provider>;
}

export function usePageNote(note: string) {
  const setNote = useContext(PageNoteContext);
  useEffect(() => {
    setNote(note);
    return () => setNote(null);
  }, [note, setNote]);
}
