// The unit price to refund when a sold item comes back: the price on the
// sale line less that line's promotion discount. SaleDtl."Discount" is the
// discount for the whole line (all its units), so it is spread per unit.
export function returnUnitPrice(line) {
  const price = Number(line.Price) || 0;
  const qty = Number(line.Qty) || 0;
  const discount = Number(line.Discount) || 0;
  if (qty <= 0 || discount <= 0) return price;
  return Math.round((price - discount / qty) * 100) / 100;
}
