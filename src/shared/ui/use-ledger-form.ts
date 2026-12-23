"use client";

import { useId } from "react";
import { useForm, type UseFormInput } from "@mantine/form";

/**
 * 專案統一的 useForm：預設 uncontrolled，並給每個表單一個唯一的 name。
 * getInputNode 用 document.querySelector 找 data-path，而 data-path 預設只是欄位路徑；
 * 同一頁有好幾個同欄位名的表單（設定頁的新增、往來款的每列結清）時，會聚焦到別的表單。
 * 帶上唯一 name 後，data-path 會加上這個表單的前綴。
 */
export function useLedgerForm<Values extends Record<string, unknown>>(input: UseFormInput<Values>) {
  // Mantine 只接受英數字與減號，React 的 useId 會帶底線等符號（例如 _r_p_），去掉後仍然唯一。
  const name = `form-${useId().replace(/[^a-zA-Z0-9-]/g, "")}`;
  return useForm<Values>({ mode: "uncontrolled", ...input, name });
}
