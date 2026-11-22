import { EmptyState } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * 各頁共用的空狀態：Mantine EmptyState，標題是真正的 h2／h3（依所在區塊層級），下面一句說明與動作按鈕。
 * 保留 empty-state class，讓各頁既有的間距規則照樣套用。
 */
export function LedgerEmpty({ title, order, description, actions, note, className }: {
  title: ReactNode;
  order: 2 | 3;
  description?: ReactNode;
  actions?: ReactNode;
  /** 按鈕下方的補充小字，例如「上月沒有可複製的預算」。 */
  note?: ReactNode;
  className?: string;
}) {
  return <EmptyState className={className ? `empty-state ${className}` : "empty-state"}>
    <EmptyState.Title order={order}>{title}</EmptyState.Title>
    {description && <EmptyState.Description>{description}</EmptyState.Description>}
    {actions && <EmptyState.Actions>{actions}</EmptyState.Actions>}
    {note && <small className="muted">{note}</small>}
  </EmptyState>;
}
