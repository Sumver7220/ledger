"use client";

import { Popover } from "@mantine/core";
import { Info } from "lucide-react";

/** 「怎麼算的」說明：平常收起來，點 ⓘ 才顯示，手機上也點得到（hover 提示在觸控裝置看不到）。 */
export function InfoTip({ label, children }: { label: string; children: React.ReactNode }) {
  return <Popover position="bottom" shadow="md" withArrow width={240} withinPortal>
    <Popover.Target>
      <button type="button" className="info-tip" aria-label={label}><Info strokeWidth={1.75} aria-hidden="true" /></button>
    </Popover.Target>
    <Popover.Dropdown className="info-tip-body">{children}</Popover.Dropdown>
  </Popover>;
}
