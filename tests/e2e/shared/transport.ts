/** 測試送出 HTTP 請求的方式；預設走真的網路。 */
export type Transport = (url: URL, init: RequestInit) => Promise<Response>;

let current: Transport = (url, init) => fetch(url, init);

/** 後端測試改成直接呼叫 API 函式時使用；前端測試不設定，維持打真的伺服器。 */
export function setTransport(transport: Transport): void {
  current = transport;
}

export const send: Transport = (url, init) => current(url, init);
