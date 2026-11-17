"use client";

import { Check, Moon, Sun } from "lucide-react";
import { ActionIcon, ColorSwatch, Menu, VisuallyHidden, useMantineColorScheme, type MantineColorScheme } from "@mantine/core";
import { useLedgerPalette } from "./use-ledger-palette";
import type { LedgerPalette } from "@/lib/ledger-palette";

const options: { value: MantineColorScheme; label: string }[] = [
  { value: "auto", label: "跟隨系統" },
  { value: "light", label: "淺色" },
  { value: "dark", label: "深色" },
];

const palettes: { value: LedgerPalette; label: string }[] = [
  { value: "sage", label: "灰綠" },
  { value: "blue", label: "藍橙" },
];

// 外觀切換：選擇存在這台裝置（Mantine 寫進 localStorage），預設跟隨系統。
// 觸發鈕的圖示用 CSS 依目前實際的配色切換，伺服器與瀏覽器輸出一致，不會有 hydration 差異。
export function ColorSchemeMenu() {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const { palette, setPalette } = useLedgerPalette();
  return <Menu position="bottom-end" shadow="md" width={224}>
    <Menu.Target>
      <ActionIcon className="color-scheme-trigger" variant="subtle" color="gray" size={36} aria-label="外觀">
        <Sun className="color-scheme-sun" size={18} strokeWidth={1.8} aria-hidden="true" />
        <Moon className="color-scheme-moon" size={18} strokeWidth={1.8} aria-hidden="true" />
      </ActionIcon>
    </Menu.Target>
    <Menu.Dropdown bg="var(--color-paper)" c="var(--color-ink)" style={{ borderColor: "var(--color-control)" }}>
      <Menu.Label>明暗模式</Menu.Label>
      <Menu.RadioGroup value={colorScheme} onChange={(value) => setColorScheme(value as MantineColorScheme)}>
        {options.map((option) => <Menu.RadioItem key={option.value} value={option.value} closeMenuOnClick
          checkIcon={<Check size={16} strokeWidth={1.8} aria-hidden="true" />}>
          {option.label}{colorScheme === option.value && <VisuallyHidden>（使用中）</VisuallyHidden>}
        </Menu.RadioItem>)}
      </Menu.RadioGroup>
      <Menu.Divider />
      <Menu.Label>介面配色</Menu.Label>
      <Menu.RadioGroup value={palette} onChange={(value) => setPalette(value as LedgerPalette)}>
        {palettes.map((option) => <Menu.RadioItem key={option.value} value={option.value} closeMenuOnClick
          checkIcon={<Check size={16} strokeWidth={1.8} aria-hidden="true" />}
          rightSection={<ColorSwatch color={`var(--ledger-swatch-${option.value})`} size={16} aria-hidden="true" />}>
          {option.label}{palette === option.value && <VisuallyHidden>（使用中）</VisuallyHidden>}
        </Menu.RadioItem>)}
      </Menu.RadioGroup>
      <Menu.Label>選擇儲存在此瀏覽器</Menu.Label>
    </Menu.Dropdown>
  </Menu>;
}
