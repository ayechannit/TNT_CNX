// Member discount (CNX). MDY verifies members by SMS OTP; CNX does not -
// a member's discount is filled in automatically. The cashier can still
// type a different discount, which then stays as typed.
export const MEMBER_DISCOUNT_PERCENT = 10;

export function memberDiscount(itemsTotal) {
  return Math.round((Number(itemsTotal) || 0) * MEMBER_DISCOUNT_PERCENT / 100);
}

// Which member card the sale uses: the customer's own, else the member the
// cashier picked for a non-member ("borrowed"), else one already saved on
// the sale being edited.
export function effectiveMemberId(customer, chosenMember, savedMemberId) {
  if (customer?.memberID) return customer.memberID;
  if (chosenMember?.memberID) return chosenMember.memberID;
  return savedMemberId || "";
}
