/**
 * 把文字寫進剪貼簿，回傳是否成功。必須在使用者點擊的當下呼叫。
 * navigator.clipboard 只在 HTTPS 或 localhost 存在；用 http 區網位址（例如手機連開發機）時改用
 * 隱藏 textarea + execCommand("copy")，iOS Safari 也支援這個做法。
 */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* 改用下面的備援。 */ }
  }
  return legacyCopy(text);
}

function legacyCopy(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  // 字級 16px 避免 iOS 聚焦時放大畫面；移出可視範圍但仍可被選取。
  area.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0;font-size:16px;";
  document.body.appendChild(area);
  const selection = document.getSelection();
  const previous = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  area.focus();
  area.select();
  area.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  area.remove();
  if (previous && selection) { selection.removeAllRanges(); selection.addRange(previous); }
  return ok;
}

/** 複製失敗時，把元素內的文字整段選起來，方便使用者長按或 Ctrl+C 自己複製。 */
export function selectContents(element: HTMLElement | null) {
  if (!element) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
