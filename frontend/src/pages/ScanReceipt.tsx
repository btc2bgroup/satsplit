import { type ChangeEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type ReceiptBillCreate, type ReceiptScan } from "../api";
import ModeTabs from "../components/ModeTabs";
import PhotoCard from "../components/PhotoCard";
import ReceiptReview from "../components/ReceiptReview";
import SEO from "../components/SEO";
import { LANGUAGES } from "../lib/receipt";
import { preparePhoto } from "../lib/photo";

type Photo = Awaited<ReturnType<typeof preparePhoto>>;

export default function ScanReceipt() {
  const navigate = useNavigate();
  const [step, setStep] = useState<"photo" | "reading" | "review">("photo");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [scan, setScan] = useState<ReceiptScan | null>(null);
  const [language, setLanguage] = useState("");
  const [error, setError] = useState("");

  async function read(picture: Photo) {
    setError("");
    setStep("reading");
    try {
      setScan(await api.scanReceipt(picture.base64, language || null));
      setStep("review");
    } catch (err) {
      setError((err as Error).message || "Receipt scanning failed.");
      setStep("photo");
    }
  }

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // so the same file can be picked again
    if (!file) return;
    setError("");
    try {
      const picture = await preparePhoto(file);
      setPhoto(picture);
      await read(picture);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleCreate(data: ReceiptBillCreate) {
    const { short_code, host_token } = await api.createReceiptBill({ ...data, photo: photo?.base64 });
    const stored = JSON.parse(localStorage.getItem("created_bills") || "[]");
    localStorage.setItem("created_bills", JSON.stringify([...stored, short_code]));
    localStorage.setItem(`receipt_host_${short_code}`, host_token);
    navigate(`/bill/${short_code}`);
  }

  function restart() {
    setStep("photo");
    setPhoto(null);
    setScan(null);
    setError("");
  }

  const pickClass = "block w-full text-center font-semibold py-3 rounded-lg transition cursor-pointer focus-within:ring-2 focus-within:ring-gray-900";

  return (
    <div className="space-y-6">
      <SEO
        title="Split a Receipt by Item — SatSplit"
        description="Take a photo of the receipt, share a link, and let everyone pick what they had and pay their part over the Bitcoin Lightning Network."
        path="/receipt"
      />
      <div className="text-center space-y-2">
        <h1 className="text-2xl font-bold">{step === "review" ? "Check the Receipt" : "Split a Receipt by Item"}</h1>
        <p className="text-gray-500">
          {step === "review"
            ? "Correct anything that looks wrong before you share it."
            : "Snap the receipt, share a link, and everyone pays for what they had."}
        </p>
      </div>

      {step === "photo" && (
        <>
          <ModeTabs />
          <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-4">
            <div>
              <label htmlFor="receipt_language" className="block text-sm text-gray-600 mb-1">Show items in</label>
              <select
                id="receipt_language"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full bg-white border border-gray-300 rounded-lg px-4 py-3 text-gray-900 focus:outline-none focus:border-[#f7931a]"
              >
                <option value="">Language of the receipt</option>
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            </div>
            <label className={`${pickClass} bg-[#f7931a] hover:bg-[#e8851a] text-white`}>
              Take Photo
              <input type="file" accept="image/*" capture="environment" onChange={handleFile} className="sr-only" />
            </label>
            <label className={`${pickClass} bg-gray-200 hover:bg-gray-300 text-gray-700`}>
              Choose from Gallery
              <input type="file" accept="image/*" onChange={handleFile} className="sr-only" />
            </label>
            {error && (
              <div role="alert" className="text-sm text-red-600 space-y-2">
                <p>{error}</p>
                {photo && (
                  <button type="button" onClick={() => read(photo)} className="underline">
                    Try this photo again
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setScan(null);
                setError("");
                setStep("review");
              }}
              className="block mx-auto text-sm underline text-gray-600"
            >
              Enter the items myself
            </button>
            <p className="text-xs text-gray-500 text-center">
              The photo is read by an outside AI service and shown to everyone with the link. Cover anything private first.
            </p>
          </div>
        </>
      )}

      {step === "reading" && (
        <div className="bg-white border border-gray-200 rounded-xl p-6 text-center space-y-4" role="status">
          {photo && <img src={photo.dataUrl} alt="" className="max-h-64 mx-auto rounded-lg" />}
          <p className="text-gray-600 animate-pulse">Reading items and checking they add up…</p>
        </div>
      )}

      {step === "review" && (
        <>
          {photo && <PhotoCard src={photo.dataUrl} subtitle="Compare it with the items below" />}
          <ReceiptReview scan={scan} onSubmit={handleCreate} />
          <button type="button" onClick={restart} className="block mx-auto text-sm underline text-gray-600">
            Start over
          </button>
        </>
      )}
    </div>
  );
}
