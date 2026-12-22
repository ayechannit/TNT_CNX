// A sale return first cancels what the customer still owes on the sale;
// only the rest is paid back in cash (same rule as create_sale_return, 0029).
export function splitReturn(returnAmount, owed) {
  const amount = Math.max(Number(returnAmount) || 0, 0);
  const debt = Math.max(Number(owed) || 0, 0);
  const debtCancelled = Math.min(debt, amount);
  return { debtCancelled, cashBack: amount - debtCancelled, stillOwes: debt - debtCancelled };
}
