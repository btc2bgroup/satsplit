import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { api, type BillOut, type JoinResponse } from "../api";
import HostReceipt from "../components/HostReceipt";
import ReceiptClaim from "../components/ReceiptClaim";
import BillSummary from "../components/BillSummary";
import JoinForm from "../components/JoinForm";
import InvoiceDisplay from "../components/InvoiceDisplay";
import ShareLink from "../components/ShareLink";
import ParticipantList from "../components/ParticipantList";

const RECEIPT_REFRESH_MS = 10_000;

export default function ViewBill() {
  const { shortCode } = useParams<{ shortCode: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [bill, setBill] = useState<BillOut | null>(null);
  const [joinData, setJoinData] = useState<JoinResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // Read on first render rather than in an effect, so the banner does not need a
  // second render pass to appear.
  const [showDonationBanner, setShowDonationBanner] = useState(
    () => searchParams.get("donated") === "1",
  );
  const isCreator = (() => {
    const stored = JSON.parse(localStorage.getItem("created_bills") || "[]");
    return stored.includes(shortCode);
  })();

  // Strip the marker from the URL so a refresh does not re-show the banner.
  useEffect(() => {
    if (searchParams.get("donated") !== "1") return;
    const next = new URLSearchParams(searchParams);
    next.delete("donated");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (!shortCode) return;
    api
      .getBill(shortCode)
      .then(setBill)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [shortCode]);

  const isReceipt = !!bill?.items?.length;

  // Guests claim items at the same time, so keep the list reasonably fresh.
  useEffect(() => {
    if (!shortCode || !isReceipt) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      api.getBill(shortCode).then(setBill).catch(() => {});
    }, RECEIPT_REFRESH_MS);
    return () => clearInterval(timer);
  }, [shortCode, isReceipt]);

  async function refresh() {
    setBill(await api.getBill(shortCode!));
  }

  async function handleJoin(name: string) {
    const data = await api.joinBill(shortCode!, name);
    setJoinData(data);
  }

  if (loading) {
    return <p className="text-center text-gray-500">Loading...</p>;
  }

  if (error || !bill) {
    return <p className="text-center text-red-600">{error || "Bill not found"}</p>;
  }

  if (isReceipt && !isCreator) {
    return (
      <>
        <title>What did you have? — SatSplit</title>
        <meta name="robots" content="noindex,nofollow" />
        <ReceiptClaim bill={bill} onChanged={refresh} />
      </>
    );
  }

  return (
    <div className="space-y-6">
      <title>Pay your share — SatSplit</title>
      <meta name="robots" content="noindex,nofollow" />
      {showDonationBanner && (
        <div className="bg-green-50 border border-green-200 rounded-lg p-4 flex items-center justify-between">
          <span className="text-green-800 text-sm font-medium">Thanks for the donation!</span>
          <button
            onClick={() => setShowDonationBanner(false)}
            className="text-green-600 hover:text-green-800 text-lg leading-none"
          >
            &times;
          </button>
        </div>
      )}
      <BillSummary bill={bill} shareUrl={isCreator ? `${window.location.origin}/bill/${shortCode}` : undefined} />

      {isCreator && <ShareLink shortCode={shortCode!} />}

      {isReceipt && <HostReceipt bill={bill} onChanged={refresh} />}

      {isCreator && !isReceipt && (bill.participants.length > 0 || bill.participant_names) && (
        <ParticipantList
          shortCode={shortCode!}
          participants={bill.participants}
          predefinedNames={bill.participant_names}
          onStatusChanged={() => {
            api.getBill(shortCode!).then(setBill);
          }}
        />
      )}

      {joinData ? (
        <InvoiceDisplay
          bolt11={joinData.bolt11_invoice}
          fiatAmount={joinData.participant.share_amount_fiat}
          currency={bill.currency}
          msats={joinData.participant.share_amount_msats}
          shortCode={shortCode}
          participantId={joinData.participant.id}
          verifiable={joinData.participant.verifiable}
        />
      ) : (
        !isCreator && (
          <div className="bg-white border border-gray-200 rounded-xl p-6">
            <JoinForm
              onJoin={handleJoin}
              availableNames={
                bill.participant_names
                  ? bill.participant_names.filter(
                      (n) => !bill.participants.some(
                        (p) => p.name.toLowerCase() === n.toLowerCase() && p.status === "paid",
                      ),
                    )
                  : undefined
              }
            />
          </div>
        )
      )}
    </div>
  );
}
