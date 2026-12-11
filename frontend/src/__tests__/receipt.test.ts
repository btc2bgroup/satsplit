import { describe, expect, it } from "vitest";
import type { BillItem, BillOut, ItemClaim, ParticipantOut } from "../api";
import { defaultClaim, formatMoney, parseMoney, shareBreakdown, unitsLeft } from "../lib/receipt";

const nachos: BillItem = { id: "n", name: "Nachos", original_name: null, quantity: 1, total_price: 10 };
const beer: BillItem = { id: "b", name: "Beer", original_name: null, quantity: 4, total_price: 20 };

const guest = (name: string, ...claims: ItemClaim[]) =>
  ({ id: name, name, status: "invoice_created", claims }) as ParticipantOut;
const claim = (item: BillItem, quantity = 1, split_between = 1): ItemClaim => ({
  item_id: item.id,
  quantity,
  split_between,
});

describe("receipt maths", () => {
  it("shares charges and tip in proportion to what was ordered", () => {
    const bill = { currency: "EUR", amount: 36, charges: 3, tip: 3, items: [nachos, beer] } as BillOut;
    expect(shareBreakdown(bill, [claim(nachos, 1, 2), claim(beer, 2)])).toEqual({
      items: 15,
      charges: 1.5,
      tip: 1.5,
      total: 18,
    });
    expect(shareBreakdown(bill, []).total).toBe(0);
  });

  it("treats three thirds as a whole item", () => {
    const people = ["A", "B", "C"].map((n) => guest(n, claim(nachos, 1, 3)));
    expect(unitsLeft(nachos, people)).toBe(0);
    expect(defaultClaim(nachos, people)).toBeNull();
  });

  it("joins an existing split by default, but takes a whole unit when one is left", () => {
    expect(defaultClaim(nachos, [guest("A", claim(nachos, 1, 3))])?.split_between).toBe(3);
    expect(defaultClaim(beer, [guest("A", claim(beer, 1, 2))])?.split_between).toBe(1);
  });

  it("handles comma decimals and currencies without cents", () => {
    expect(parseMoney("12,50")).toBe(12.5);
    expect(parseMoney(" ")).toBeNaN();
    expect(formatMoney(1200, "SATS")).toBe("1200 SATS");
    expect(formatMoney(3.5, "EUR")).toBe("3.50 EUR");
  });
});
