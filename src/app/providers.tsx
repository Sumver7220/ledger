"use client";

import { MantineProvider } from "@mantine/core";
import { DatesProvider } from "@mantine/dates";
import "dayjs/locale/zh-tw";
import { ledgerCssVariables, ledgerTheme } from "@/styles/ledger-theme";

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <MantineProvider theme={ledgerTheme} cssVariablesResolver={ledgerCssVariables} defaultColorScheme="auto">
      <DatesProvider settings={{ locale: "zh-tw", firstDayOfWeek: 0 }}>
        {children}
      </DatesProvider>
    </MantineProvider>
  );
}
