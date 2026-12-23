"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Modal } from "@mantine/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";

const NavigationGuardContext = createContext<{
  userId: string;
  setBlocked: (blocked: boolean) => void;
  /** 沒有未儲存的修改時直接執行；有的話先用站內對話框確認，確認離開才執行。 */
  confirmNavigation: (proceed: () => void) => void;
} | null>(null);

export function NavigationGuardProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [blocked, setBlocked] = useState(false);
  const [pending, setPending] = useState(false);
  const proceedRef = useRef<(() => void) | null>(null);
  const confirmNavigation = useCallback((proceed: () => void) => {
    if (!blocked) { proceed(); return; }
    // 站內離開與其他確認框一致，用 Mantine 對話框；關閉分頁仍只能交給瀏覽器的 beforeunload。
    proceedRef.current = proceed;
    setPending(true);
  }, [blocked]);

  useEffect(() => {
    if (!blocked) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [blocked]);

  function stay() {
    proceedRef.current = null;
    setPending(false);
  }
  function leave() {
    const proceed = proceedRef.current;
    proceedRef.current = null;
    setPending(false);
    proceed?.();
  }

  const value = useMemo(() => ({ userId, setBlocked, confirmNavigation }), [userId, confirmNavigation]);
  return <NavigationGuardContext.Provider value={value}>
    {children}
    <Modal opened={pending} onClose={stay} title="還有尚未儲存的修改" centered>
      <p>這些修改還沒存進帳本。先離開的話，修改會暫存在這個分頁，回到這一頁時可以繼續。</p>
      <div className="transaction-edit-actions">
        <Button type="button" data-autofocus onClick={stay}>留下繼續編輯</Button>
        <Button type="button" variant="default" color="brick" onClick={leave}>先離開</Button>
      </div>
    </Modal>
  </NavigationGuardContext.Provider>;
}

export function useNavigationGuard() {
  const context = useContext(NavigationGuardContext);
  if (!context) throw new Error("NavigationGuardProvider is required");
  return context;
}

export function GuardedLink({ onNavigate, ...props }: ComponentProps<typeof Link>) {
  const { confirmNavigation } = useNavigationGuard();
  const router = useRouter();
  return <Link {...props} onNavigate={(event) => {
    // 沒有阻擋時 confirmNavigation 會同步執行，交給 Link 照常導覽；
    // 有阻擋時先取消這次導覽，等使用者在對話框選「先離開」後再自行前往。
    let deferred = false;
    let allowedNow = false;
    confirmNavigation(() => {
      if (!deferred) { allowedNow = true; return; }
      onNavigate?.({ preventDefault() {} } as Parameters<NonNullable<typeof onNavigate>>[0]);
      const href = typeof props.href === "string" ? props.href : props.href.pathname ?? "/";
      const options = { scroll: props.scroll ?? true };
      if (props.replace) router.replace(href, options); else router.push(href, options);
    });
    if (allowedNow) { onNavigate?.(event); return; }
    deferred = true;
    event.preventDefault();
  }} />;
}
