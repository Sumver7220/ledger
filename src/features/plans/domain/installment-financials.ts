export function distributeInstallmentAmount(totalAmount: number, totalPeriods: number) {
  const regularAmount = Math.floor(totalAmount / totalPeriods);
  const lastPeriodRemainder = totalAmount % totalPeriods;
  return Array.from({ length: totalPeriods }, (_, index) =>
    regularAmount + (index === totalPeriods - 1 ? lastPeriodRemainder : 0),
  );
}

export function isCarriedOverPeriod(sequence: number, processedPeriods: number, backfillTransactions: boolean) {
  return sequence <= processedPeriods && !backfillTransactions;
}

export function adjustedLastPeriodAmount(lastAmount: number, plannedAmount: number, actualAmount: number) {
  return lastAmount + plannedAmount - actualAmount;
}
