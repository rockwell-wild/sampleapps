export const SERIES_COLORS = [
  "var(--chart-total)",
  "var(--chart-alt)",
  "var(--chart-up)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];
export const colorOf = (i: number) => SERIES_COLORS[i % SERIES_COLORS.length]!;
