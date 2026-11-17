"use client";

import { useEffect, useState } from "react";
import { Autocomplete } from "@mantine/core";
import type { Schemas } from "@/contracts";
import { counterpartyLabel } from "@/lib/debt-labels";

type Counterparty = Schemas["Counterparty"];

// 表單開著的期間只讀一次。回應遺失後關掉再打開時，若重新讀到剛建立的對象，
// 送出內容就會從新名字變成現有對象，防重複鍵跟著改變而多記一筆。
export function useCounterparties() {
  const [items, setItems] = useState<Counterparty[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void fetch("/api/v1/counterparties", { cache: "no-store" }).catch(() => null).then(async (response) => {
      const result = response?.ok ? await response.json() as Schemas["CounterpartyList"] : null;
      if (!active) return;
      if (result) setItems(result.items);
      else setFailed(true);
    });
    return () => { active = false; };
  }, []);
  return { items, failed };
}

// 表單送出時用：有 counterpartyId 就記到現有的人，否則用 counterpartyNewName 建立新的人。
export function counterpartyFromForm(form: FormData, index = 0) {
  const counterpartyId = String(form.getAll("counterpartyId")[index] ?? "");
  return counterpartyId ? { counterpartyId } : { newName: String(form.getAll("counterpartyNewName")[index] ?? "").trim() };
}

export function CounterpartyField({ items, failed, label, ariaLabel, placeholder, autoFocusField }: {
  items: Counterparty[];
  failed: boolean;
  label?: string;
  ariaLabel?: string;
  placeholder?: string;
  autoFocusField?: boolean;
}) {
  const [text, setText] = useState("");
  const [separate, setSeparate] = useState(false);
  const typed = text.trim();
  const match = items.find((item) => counterpartyLabel(item) === typed);
  const shown = counterpartyLabel(match ?? { name: typed });
  return <div className="counterparty-field">
    <Autocomplete
      name="counterparty" label={label} aria-label={ariaLabel ?? label} placeholder={placeholder ?? "姓名或稱呼"} required maxLength={80}
      data-autofocus={autoFocusField || undefined}
      data={[...new Set(items.map(counterpartyLabel))]} value={text}
      onChange={(value) => { setText(value); setSeparate(false); }}
    />
    <input type="hidden" name="counterpartyId" value={match && !separate ? match.counterpartyId : ""} readOnly />
    <input type="hidden" name="counterpartyNewName" value={match?.name ?? typed} readOnly />
    {match && <p className="counterparty-hint" role="status">
      {separate ? <>會新增另一位同名的「{match.name}」。</> : <>會記到現有的「{shown}」。</>}
      <button type="button" onClick={() => setSeparate(!separate)}>{separate ? "改回現有的" : "是另一位同名的人"}</button>
    </p>}
    {failed && <p className="counterparty-hint" role="status">目前讀不到現有對象，這筆會新增一位。</p>}
  </div>;
}
