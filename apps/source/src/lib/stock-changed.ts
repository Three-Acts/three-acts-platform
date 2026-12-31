/** Tells whoever typed a stock count why another one was saved: units sell, and colleagues edit, at the same time. */
export const stockChanged = (typed: number, saved: number) => ({
  tone: "info" as const,
  duration: 8000,
  title: "Stock changed while you were editing",
  description: `Your count of ${typed} is now ${saved}, because of a sale or someone else’s change.`
});
