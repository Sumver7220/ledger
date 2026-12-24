"use client";

import { useEffect, type RefObject } from "react";

/**
 * 系統鍵盤蓋住表單底部多少，寫進 --keyboard-inset，樣式用它把「儲存」移到鍵盤上方（NV-F05）。
 * iPhone 的鍵盤只縮小 visual viewport、不改版面高度，所以用表單底緣和可見範圍的差距來算；放大畫面時不算。
 */
export function useKeyboardInset(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const node = ref.current;
      if (!node) return;
      const hidden = node.getBoundingClientRect().bottom - viewport.offsetTop - viewport.height;
      // 網址列收合也會差幾十 px，那不是鍵盤。
      const inset = viewport.scale > 1.01 || hidden < 80 ? 0 : Math.round(hidden);
      node.style.setProperty("--keyboard-inset", `${inset}px`);
      node.toggleAttribute("data-keyboard", inset > 0);
    };
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [ref]);
}
