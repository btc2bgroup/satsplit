import { type FormEvent, useState } from "react";
import { api, type BillItem, type BillOut, type ItemClaim } from "../api";
import {
  MAX_SPLIT,
  claimCost,
  claimsOn,
  defaultClaim,
  fits,
  formatAmount,
  formatMoney,
  shareBreakdown,
  unitsLeft,
} from "../lib/receipt";
import InvoiceDisplay from "./InvoiceDisplay";
import PhotoCard from "./PhotoCard";

interface Props {
  bill: BillOut;
  onChanged: () => Promise<void>;
}

/** What a guest sees: tick what you had, then pay for it. */
export default function ReceiptClaim({ bill, onChanged }: Props) {
  const storageKey = `receipt_guest_${bill.short_code}`;
  const [myId, setMyId] = useState(() => localStorage.getItem(storageKey));
  const me = bill.participants.find((p) => p.id === myId);
  const [name, setName] = useState(me?.name ?? "");
  const [claims, setClaims] = useState<Record<string, ItemClaim>>(() =>
    Object.fromEntries((me?.claims ?? []).map((c) => [c.item_id, c])),
  );
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const items = bill.items ?? [];
  const others = bill.participants.filter((p) => p.id !== me?.id);
  const selected = Object.values(claims);
  const share = shareBreakdown(bill, selected);

  function setClaim(itemId: string, claim: ItemClaim | null) {
    setClaims((prev) => {
      const next = { ...prev };
      if (claim) next[itemId] = claim;
      else delete next[itemId];
      return next;
    });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const { participant } = await api.claimItems(bill.short_code, name.trim(), selected, me?.id);
      localStorage.setItem(storageKey, participant.id);
      await onChanged();
      setMyId(participant.id);
      setEditing(false);
      window.scrollTo?.({ top: 0 });
    } catch (err) {
      setError((err as Error).message || "Something went wrong");
      // Most failures mean someone else got there first; show what is left.
      onChanged().catch(() => {});
    } finally {
      setLoading(false);
    }
  }

  if (me?.bolt11_invoice && (!editing || me.status === "paid")) {
    return (
      <div className="space-y-4">
        <InvoiceDisplay
          key={me.bolt11_invoice}
          bolt11={me.bolt11_invoice}
          fiatAmount={me.share_amount_fiat}
          currency={bill.currency}
          msats={me.share_amount_msats}
          shortCode={bill.short_code}
          participantId={me.id}
          verifiable={me.verifiable}
          alreadyPaid={me.status === "paid"}
          onPaid={() => onChanged().catch(() => {})}
        />
        <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-2 text-sm">
          <h2 className="font-semibold text-gray-900">Your items</h2>
          {(me.claims ?? []).map((c) => {
            const item = items.find((i) => i.id === c.item_id);
            return item ? (
              <div key={c.item_id} className="flex justify-between gap-4 text-gray-600">
                <span>
                  {c.quantity > 1 && `${c.quantity} × `}
                  {item.name}
                  {c.split_between > 1 && ` (split ${c.split_between} ways)`}
                </span>
                <span className="tabular-nums">{formatAmount(claimCost(item, c), bill.currency)}</span>
              </div>
            ) : null;
          })}
          {me.status !== "paid" && (
            <button type="button" onClick={() => setEditing(true)} className="underline text-gray-700 pt-2">
              Change my items
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <p className="text-sm text-gray-500">
          {bill.description || "Receipt"} · {items.length} {items.length === 1 ? "item" : "items"}
        </p>
        <h1 className="text-2xl font-bold">What did you have?</h1>
      </div>

      {bill.has_photo && <PhotoCard src={api.photoUrl(bill.short_code)} subtitle="Check the items and prices" />}

      <div>
        <label htmlFor="guest_name" className="block text-sm text-gray-600 mb-1">Your name</label>
        <input
          id="guest_name"
          required
          maxLength={100}
          placeholder="Alex"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full bg-white border border-gray-300 rounded-lg px-4 py-3 text-gray-900 placeholder-gray-400 focus:outline-none focus:border-[#f7931a] transition"
        />
      </div>

      <ul className="space-y-2">
        {items.map((item) => (
          <ItemRow
            key={item.id}
            item={item}
            bill={bill}
            others={others}
            claim={claims[item.id]}
            onChange={(claim) => setClaim(item.id, claim)}
          />
        ))}
      </ul>

      <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-2 text-sm">
        <Row label="Your items" value={formatAmount(share.items, bill.currency)} />
        {!!bill.charges && (
          <Row
            label={bill.charges > 0 ? "Tax and service share" : "Discount share"}
            value={formatAmount(share.charges, bill.currency)}
          />
        )}
        {!!bill.tip && <Row label="Tip" value={formatAmount(share.tip, bill.currency)} />}
        <div className="flex justify-between items-baseline border-t border-gray-200 pt-3">
          <span className="font-medium text-gray-900">You owe</span>
          <span className="text-2xl font-bold tabular-nums">{formatMoney(share.total, bill.currency)}</span>
        </div>
        {error && <p role="alert" className="text-red-600">{error}</p>}
        <button
          type="submit"
          disabled={loading || selected.length === 0}
          className="w-full bg-[#f7931a] hover:bg-[#e8851a] text-white text-base font-semibold py-3 rounded-lg transition disabled:opacity-50"
        >
          {loading ? "Creating invoice..." : "Pay with Lightning"}
        </button>
      </div>
    </form>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-gray-600">
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

interface ItemRowProps {
  item: BillItem;
  bill: BillOut;
  others: BillOut["participants"];
  claim?: ItemClaim;
  onChange: (claim: ItemClaim | null) => void;
}

function ItemRow({ item, bill, others, claim, onChange }: ItemRowProps) {
  const left = unitsLeft(item, others);
  const takenBy = claimsOn(item, others).map((c) => c.name).join(", ");
  const available = left > 0;
  const stepClass = "w-9 h-9 rounded-lg bg-gray-200 hover:bg-gray-300 text-gray-700 disabled:opacity-40";
  const canAdd = claim && claim.quantity < item.quantity && fits(left, claim.quantity + 1, claim.split_between);

  return (
    <li
      className={`bg-white border rounded-xl p-4 ${claim ? "border-[#f7931a]" : "border-gray-200"} ${
        !available && !claim ? "opacity-60" : ""
      }`}
    >
      <label className={`flex gap-3 ${available || claim ? "cursor-pointer" : ""}`}>
        <input
          type="checkbox"
          checked={!!claim}
          disabled={!available && !claim}
          onChange={(e) => onChange(e.target.checked ? defaultClaim(item, others) : null)}
          className="w-5 h-5 mt-0.5 accent-[#f7931a]"
        />
        <span className="flex-1 min-w-0">
          <span className="block font-medium text-gray-900">
            {item.quantity > 1 && `${item.quantity} × `}
            {item.name}
          </span>
          {item.original_name && <span className="block text-sm italic text-gray-500">{item.original_name}</span>}
          {item.quantity > 1 && (
            <span className="block text-sm text-gray-500">
              {formatAmount(item.total_price / item.quantity, bill.currency)} each
            </span>
          )}
          {takenBy && (
            <span className="block text-sm text-gray-500">
              {available ? `Also claimed by ${takenBy}` : `Taken by ${takenBy}`}
            </span>
          )}
        </span>
        <span className="tabular-nums text-gray-900">
          {formatAmount(claim ? claimCost(item, claim) : item.total_price, bill.currency)}
        </span>
      </label>

      {claim && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 mt-3 pl-8 text-sm text-gray-600">
          {item.quantity > 1 && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label={`Fewer ${item.name}`}
                disabled={claim.quantity <= 1}
                onClick={() => onChange({ ...claim, quantity: claim.quantity - 1 })}
                className={stepClass}
              >
                −
              </button>
              <span className="tabular-nums" aria-live="polite">{claim.quantity}</span>
              <button
                type="button"
                aria-label={`More ${item.name}`}
                disabled={!canAdd}
                onClick={() => onChange({ ...claim, quantity: claim.quantity + 1 })}
                className={stepClass}
              >
                +
              </button>
            </div>
          )}
          <select
            aria-label={`Share ${item.name}`}
            value={claim.split_between}
            onChange={(e) => onChange({ ...claim, split_between: Number(e.target.value) })}
            className="bg-white border border-gray-300 rounded-lg px-3 py-2 text-gray-700"
          >
            {Array.from({ length: Math.max(MAX_SPLIT, claim.split_between) }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n} disabled={!fits(left, claim.quantity, n)}>
                {n === 1 ? "Just me" : `Split ${n} ways`}
              </option>
            ))}
          </select>
        </div>
      )}
    </li>
  );
}
