import type { BillItem, BillOut, ItemClaim, ParticipantOut } from "../api";

export const CURRENCIES = [
  "USD", "EUR", "GBP", "JPY", "CNY", "AUD", "CAD", "CHF", "HKD", "SGD", "SEK", "NOK", "KRW", "INR", "BRL", "SATS",
];

export const LANGUAGES = [
  "English", "Dutch", "German", "French", "Spanish", "Portuguese", "Italian", "Hungarian", "Japanese", "Korean",
  "Chinese", "Thai",
];

const ZERO_DECIMAL = new Set(["SATS", "JPY", "KRW"]);
const EPSILON = 1e-9;
export const MAX_SPLIT = 20;

export function decimalsFor(currency: string): number {
  return ZERO_DECIMAL.has(currency) ? 0 : 2;
}

export function roundMoney(value: number, currency: string): number {
  const factor = 10 ** decimalsFor(currency);
  return Math.round(value * factor + EPSILON) / factor;
}

export function formatAmount(value: number, currency: string): string {
  return value.toFixed(decimalsFor(currency));
}

export function formatMoney(value: number, currency: string): string {
  return `${formatAmount(value, currency)} ${currency}`;
}

/** Accepts a comma as decimal separator. Returns NaN for anything unusable. */
export function parseMoney(value: string): number {
  const text = value.trim().replace(",", ".");
  return text ? Number(text) : NaN;
}

export function claimCost(item: BillItem, claim: Pick<ItemClaim, "quantity" | "split_between">): number {
  return (item.total_price * claim.quantity) / (item.quantity * claim.split_between);
}

/** A preview only: the server computes the amount that is actually invoiced. */
export function shareBreakdown(bill: BillOut, claims: ItemClaim[]) {
  const items = bill.items ?? [];
  const subtotal = items.reduce((sum, i) => sum + i.total_price, 0);
  const ordered = claims.reduce((sum, c) => {
    const item = items.find((i) => i.id === c.item_id);
    return item ? sum + claimCost(item, c) : sum;
  }, 0);
  const part = subtotal ? ordered / subtotal : 0;
  return {
    items: ordered,
    charges: part * (bill.charges ?? 0),
    tip: part * (bill.tip ?? 0),
    total: roundMoney(part * bill.amount, bill.currency),
  };
}

export function claimsOn(item: BillItem, participants: ParticipantOut[]) {
  return participants.flatMap((p) =>
    (p.claims ?? []).filter((c) => c.item_id === item.id).map((c) => ({ ...c, name: p.name, paid: p.status === "paid" })),
  );
}

/** Units nobody has claimed yet; fractional when an item is being shared. */
export function unitsLeft(item: BillItem, participants: ParticipantOut[]): number {
  const taken = claimsOn(item, participants).reduce((sum, c) => sum + c.quantity / c.split_between, 0);
  const left = item.quantity - taken;
  return left < EPSILON ? 0 : left;
}

export function fits(left: number, quantity: number, splitBetween: number): boolean {
  return quantity / splitBetween <= left + EPSILON;
}

/** Start from how others are already sharing the item, so joining in takes one tap. */
export function defaultClaim(item: BillItem, participants: ParticipantOut[]): ItemClaim | null {
  const left = unitsLeft(item, participants);
  if (!left) return null;
  const inUse = claimsOn(item, participants).map((c) => c.split_between).filter((s) => s > 1);
  const wholeLeft = fits(left, 1, 1);
  const candidates = wholeLeft ? [1] : [...inUse, ...Array.from({ length: MAX_SPLIT }, (_, i) => i + 1)];
  const split = candidates.find((s) => fits(left, 1, s));
  return split ? { item_id: item.id, quantity: 1, split_between: split } : null;
}
