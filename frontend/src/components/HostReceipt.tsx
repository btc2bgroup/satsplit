import { api, type BillOut } from "../api";
import { claimsOn, formatAmount, formatMoney, unitsLeft } from "../lib/receipt";
import ParticipantList from "./ParticipantList";
import PhotoCard from "./PhotoCard";

interface Props {
  bill: BillOut;
  onChanged: () => Promise<void>;
}

/** What the host sees after sharing: who claimed what, who paid, and what is left. */
export default function HostReceipt({ bill, onChanged }: Props) {
  const hostToken = localStorage.getItem(`receipt_host_${bill.short_code}`);
  const items = bill.items ?? [];
  const claimed = bill.participants.reduce((sum, p) => sum + p.share_amount_fiat, 0);
  const paid = bill.participants
    .filter((p) => p.status === "paid")
    .reduce((sum, p) => sum + p.share_amount_fiat, 0);

  async function release(participantId: string) {
    await api.releaseParticipant(bill.short_code, participantId, hostToken!);
    await onChanged();
  }

  return (
    <>
      {bill.has_photo && <PhotoCard src={api.photoUrl(bill.short_code)} subtitle="Visible to everyone with the link" />}

      {bill.participants.length > 0 && (
        <ParticipantList
          shortCode={bill.short_code}
          participants={bill.participants}
          onStatusChanged={() => onChanged().catch(() => {})}
          currency={bill.currency}
          onRelease={hostToken ? release : undefined}
        />
      )}

      <div className="bg-white border border-gray-200 rounded-xl p-6 text-sm">
        <h3 className="text-lg font-semibold text-gray-900 mb-1">Items</h3>
        <p className="text-gray-500 mb-4">
          {formatMoney(claimed, bill.currency)} claimed, {formatMoney(paid, bill.currency)} paid. Leave what you had
          yourself unclaimed.
        </p>
        <ul className="space-y-3">
          {items.map((item) => {
            const left = unitsLeft(item, bill.participants);
            const names = claimsOn(item, bill.participants).map((c) => c.name).join(", ");
            return (
              <li key={item.id} className="flex justify-between gap-4">
                <span className="min-w-0">
                  <span className="text-gray-900">
                    {item.quantity > 1 && `${item.quantity} × `}
                    {item.name}
                  </span>
                  <span className={`block ${left ? "text-gray-500" : "text-green-700"}`}>
                    {names || "Not claimed yet"}
                    {names && left > 0 && `, ${Number(left.toFixed(2))} left`}
                  </span>
                </span>
                <span className="tabular-nums text-gray-900">{formatAmount(item.total_price, bill.currency)}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}
