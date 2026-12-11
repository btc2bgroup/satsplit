import { useState } from "react";

export default function PhotoCard({ src, subtitle }: { src: string; subtitle: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 flex items-center gap-4">
      <img src={src} alt="" className="w-12 h-16 object-cover rounded-md bg-gray-100" />
      <div className="flex-1 min-w-0">
        <p className="font-medium text-gray-900">The receipt</p>
        <p className="text-sm text-gray-500">{subtitle}</p>
      </div>
      <button type="button" onClick={() => setOpen(true)} className="text-sm font-medium underline text-gray-900">
        View photo
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Receipt photo"
          className="fixed inset-0 z-50 bg-black/80 overflow-auto p-4"
          onClick={() => setOpen(false)}
        >
          <button
            type="button"
            autoFocus
            aria-label="Close"
            className="fixed top-4 right-4 w-10 h-10 rounded-full bg-white text-gray-900 text-xl leading-none"
          >
            ×
          </button>
          <img src={src} alt="Receipt" className="max-w-full mx-auto rounded-lg" />
        </div>
      )}
    </div>
  );
}
