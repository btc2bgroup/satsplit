import { type FormEvent, useRef, useState } from "react";
import type { ReceiptBillCreate, ReceiptScan } from "../api";
import { CURRENCIES, decimalsFor, formatAmount, formatMoney, parseMoney, roundMoney } from "../lib/receipt";

interface Props {
  scan: ReceiptScan | null;
  onSubmit: (data: ReceiptBillCreate) => Promise<void>;
}

interface Draft {
  key: number;
  name: string;
  original_name: string | null;
  quantity: string;
  price: string;
}

const TIPS = [0, 10, 15, 20];

const inputClass =
  "w-full bg-white border border-gray-300 rounded-lg px-3 py-2 text-gray-900 placeholder-gray-400 focus:outline-none focus:border-[#f7931a] transition";

/** The host checks the items, adds a tip and publishes the receipt. */
export default function ReceiptReview({ scan, onSubmit }: Props) {
  const scannedCurrency = scan?.currency && CURRENCIES.includes(scan.currency) ? scan.currency : null;
  const [currency, setCurrency] = useState(scannedCurrency ?? "USD");
  const [items, setItems] = useState<Draft[]>(() =>
    scan?.items.length
      ? scan.items.map((i, key) => ({
          key,
          name: i.name,
          original_name: i.original_name,
          quantity: String(i.quantity),
          price: formatAmount(Number(i.total_price), scannedCurrency ?? "USD"),
        }))
      : [{ key: 0, name: "", original_name: null, quantity: "1", price: "" }],
  );
  const nextKey = useRef(items.length);
  const [charges, setCharges] = useState(scan?.charges ? String(scan.charges) : "");
  const [tipPercent, setTipPercent] = useState("0");
  const [customTip, setCustomTip] = useState(false);
  const [lightningAddress, setLightningAddress] = useState("");
  const [description, setDescription] = useState((scan?.merchant ?? "").slice(0, 256));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const subtotal = items.reduce((sum, i) => sum + (parseMoney(i.price) || 0), 0);
  const chargesValue = charges.trim() ? parseMoney(charges) : 0;
  const tip = roundMoney((subtotal * (parseMoney(tipPercent) || 0)) / 100, currency);
  const beforeTip = roundMoney(subtotal + (chargesValue || 0), currency);
  const mismatch =
    scan?.printed_total != null && Math.abs(beforeTip - scan.printed_total) >= 0.005 ? scan.printed_total : null;

  function update(key: number, patch: Partial<Draft>) {
    setItems((prev) => prev.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  }

  function add() {
    const key = nextKey.current++;
    setItems((prev) => [...prev, { key, name: "", original_name: null, quantity: "1", price: "" }]);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const rows = items.map((i) => ({
      name: i.name.trim(),
      original_name: i.original_name,
      quantity: Number(i.quantity),
      total_price: roundMoney(parseMoney(i.price), currency),
    }));
    if (rows.some((r) => !r.name || !(r.total_price > 0) || !Number.isInteger(r.quantity) || r.quantity < 1)) {
      setError("Every item needs a name, a whole quantity and a price above zero.");
      return;
    }
    if (Number.isNaN(chargesValue) || !(Number(parseMoney(tipPercent)) >= 0)) {
      setError("Please check the tax and tip.");
      return;
    }
    setLoading(true);
    try {
      await onSubmit({
        currency,
        lightning_address: lightningAddress.trim(),
        description: description.trim() || undefined,
        items: rows,
        charges: roundMoney(chargesValue, currency),
        tip,
      });
    } catch (err) {
      setError((err as Error).message || "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  const tipClass = (active: boolean) =>
    `flex-1 py-2 rounded-lg text-sm transition ${
      active ? "bg-[#f7931a] text-white font-medium" : "bg-gray-200 hover:bg-gray-300 text-gray-700"
    }`;

  return (
    <form onSubmit={handleSubmit} className="space-y-6 bg-white border border-gray-200 rounded-xl p-6">
      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Items</h2>
        {items.map((item, index) => (
          <div key={item.key} className="border border-gray-200 rounded-lg p-3 space-y-2">
            <div className="flex gap-2 items-center">
              <input
                aria-label={`Name of item ${index + 1}`}
                required
                maxLength={200}
                placeholder="Nachos"
                value={item.name}
                onChange={(e) => update(item.key, { name: e.target.value })}
                className={`${inputClass} flex-1 min-w-0`}
              />
              <button
                type="button"
                aria-label={`Remove item ${index + 1}`}
                disabled={items.length === 1}
                onClick={() => setItems((prev) => prev.filter((i) => i.key !== item.key))}
                className="w-8 h-8 text-xl leading-none text-gray-400 hover:text-red-600 disabled:opacity-30"
              >
                ×
              </button>
            </div>
            {item.original_name && <p className="text-xs italic text-gray-500">{item.original_name}</p>}
            <div className="flex gap-4 items-center text-sm text-gray-600">
              <label className="flex items-center gap-2">
                Qty
                <input
                  aria-label={`Quantity of item ${index + 1}`}
                  type="number"
                  min="1"
                  max="999"
                  required
                  value={item.quantity}
                  onChange={(e) => update(item.key, { quantity: e.target.value })}
                  className={`${inputClass} !w-16`}
                />
              </label>
              <label className="flex items-center gap-2 ml-auto">
                Line total
                <input
                  aria-label={`Line total of item ${index + 1}`}
                  inputMode="decimal"
                  required
                  placeholder={decimalsFor(currency) ? "0.00" : "0"}
                  value={item.price}
                  onChange={(e) => update(item.key, { price: e.target.value })}
                  className={`${inputClass} !w-24 text-right tabular-nums`}
                />
              </label>
            </div>
          </div>
        ))}
        <button type="button" onClick={add} className="text-sm font-medium underline text-gray-700">
          Add item
        </button>
      </div>

      <div className="flex gap-3">
        <div className="flex-1">
          <label htmlFor="charges" className="block text-sm text-gray-600 mb-1">Tax and service on top</label>
          <input
            id="charges"
            placeholder="0"
            value={charges}
            onChange={(e) => setCharges(e.target.value)}
            className={inputClass}
          />
          <p className="text-xs text-gray-500 mt-1">Leave empty if prices include tax. Use a minus for a discount.</p>
        </div>
        <div className="w-28">
          <label htmlFor="receipt_currency" className="block text-sm text-gray-600 mb-1">Currency</label>
          <select
            id="receipt_currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            className={inputClass}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
      </div>

      <div role="group" aria-label="Tip percentage">
        <p className="text-sm text-gray-600 mb-1">Tip</p>
        <div className="flex gap-2">
          {TIPS.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={!customTip && tipPercent === String(t)}
              onClick={() => {
                setCustomTip(false);
                setTipPercent(String(t));
              }}
              className={tipClass(!customTip && tipPercent === String(t))}
            >
              {t}%
            </button>
          ))}
          <button type="button" aria-pressed={customTip} onClick={() => setCustomTip(true)} className={tipClass(customTip)}>
            Other
          </button>
        </div>
        {customTip && (
          <input
            aria-label="Custom tip percentage"
            inputMode="decimal"
            value={tipPercent}
            onChange={(e) => setTipPercent(e.target.value)}
            className={`${inputClass} mt-2`}
          />
        )}
      </div>

      <div className="text-sm space-y-1 border-t border-gray-200 pt-4">
        <div className="flex justify-between text-gray-600">
          <span>Items</span>
          <span className="tabular-nums">{formatAmount(subtotal, currency)}</span>
        </div>
        {tip > 0 && (
          <div className="flex justify-between text-gray-600">
            <span>Tip</span>
            <span className="tabular-nums">{formatAmount(tip, currency)}</span>
          </div>
        )}
        <div className="flex justify-between font-semibold text-base">
          <span>Total</span>
          <span className="tabular-nums">{formatMoney(beforeTip + tip, currency)}</span>
        </div>
        {mismatch != null && (
          <p role="status" className="text-yellow-800 bg-yellow-50 border border-yellow-200 rounded-lg p-3 mt-2">
            The receipt says {formatMoney(mismatch, currency)}, but this adds up to {formatMoney(beforeTip, currency)}
            {tip > 0 && " before tip"}. Check the items against the photo.
          </p>
        )}
      </div>

      <div>
        <label htmlFor="receipt_address" className="block text-sm text-gray-600 mb-1">Your Lightning Address</label>
        <input
          id="receipt_address"
          required
          autoCapitalize="none"
          autoCorrect="off"
          maxLength={320}
          placeholder="you@getalby.com"
          value={lightningAddress}
          onChange={(e) => setLightningAddress(e.target.value)}
          className={inputClass}
        />
        <p className="text-xs text-gray-500 mt-1">Payments go here. SatSplit never holds funds.</p>
      </div>

      <div>
        <label htmlFor="receipt_description" className="block text-sm text-gray-600 mb-1">Description (optional)</label>
        <input
          id="receipt_description"
          maxLength={256}
          placeholder="Dinner at Mario's"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className={inputClass}
        />
      </div>

      {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
      <button
        type="submit"
        disabled={loading}
        className="w-full bg-[#f7931a] hover:bg-[#e8851a] text-white font-semibold py-3 rounded-lg transition disabled:opacity-50"
      >
        {loading ? "Creating..." : "Save & Get Share Link"}
      </button>
    </form>
  );
}
