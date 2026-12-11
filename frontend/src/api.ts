export interface BillCreate {
  amount: number;
  currency: string;
  num_people: number;
  lightning_address: string;
  description?: string;
  participant_names?: string[];
}

export interface ItemClaim {
  item_id: string;
  quantity: number;
  /** The claimed units are shared equally between this many people. */
  split_between: number;
}

export interface BillItem {
  id: string;
  name: string;
  /** As printed on the receipt, when `name` is a translation. */
  original_name: string | null;
  quantity: number;
  /** Price of the whole line, not per unit. */
  total_price: number;
}

export interface ScannedItem {
  name: string;
  original_name: string | null;
  quantity: number;
  /** Decimal string. */
  total_price: string;
}

export interface ReceiptScan {
  merchant: string | null;
  currency: string | null;
  items: ScannedItem[];
  charges: number;
  printed_total: number | null;
}

export interface ReceiptBillCreate {
  currency: string;
  lightning_address: string;
  description?: string;
  items: { name: string; original_name?: string | null; quantity: number; total_price: number }[];
  charges: number;
  tip: number;
  /** Base64 JPEG. */
  photo?: string;
}

export interface ParticipantOut {
  id: string;
  name: string;
  share_amount_msats: number;
  share_amount_fiat: number;
  status: string;
  bolt11_invoice: string | null;
  payment_hash: string | null;
  /** Whether this invoice can be checked via LUD-21. */
  verifiable: boolean;
  /** Settlement confirmed by the LN service, as opposed to marked paid by hand. */
  verified: boolean;
  preimage: string | null;
  claims?: ItemClaim[];
  created_at: string;
}

export interface BillOut {
  id: string;
  short_code: string;
  amount: number;
  currency: string;
  /** Null for receipt bills, where people join by claiming items. */
  num_people: number | null;
  lightning_address: string;
  description: string | null;
  charges?: number;
  tip?: number;
  has_photo?: boolean;
  /** Only receipt bills have items. */
  items?: BillItem[];
  participant_names: string[] | null;
  created_at: string;
  participants: ParticipantOut[];
}

export interface BillStatus {
  short_code: string;
  num_people: number | null;
  joined: number;
  paid: number;
}

export interface JoinResponse {
  participant: ParticipantOut;
  bolt11_invoice: string;
}

export interface CurrencyTotal {
  currency: string;
  total: number;
  count: number;
}

export interface DateCount {
  date: string;
  count: number;
}

export interface StatsOut {
  total_bills: number;
  total_participants: number;
  total_value_by_currency: CurrencyTotal[];
  bills_over_time: DateCount[];
  participants_over_time: DateCount[];
}

const BASE = "/api";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    let message: string;
    try {
      const json = await res.json();
      message = json.detail || JSON.stringify(json);
    } catch {
      if (res.status === 502) {
        message = "Server is temporarily unavailable. Please try again later.";
      } else if (res.status === 503) {
        message = "Service is temporarily unavailable. Please try again later.";
      } else if (res.status === 504) {
        message = "Request timed out. Please try again.";
      } else {
        message = `Unexpected error (${res.status})`;
      }
    }
    throw new ApiError(message, res.status);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const api = {
  createBill: (data: BillCreate) =>
    request<BillOut>("/bills", { method: "POST", body: JSON.stringify(data) }),

  getBill: (code: string) => request<BillOut>(`/bills/${code}`),

  getStatus: (code: string) => request<BillStatus>(`/bills/${code}/status`),

  joinBill: (code: string, name: string) =>
    request<JoinResponse>(`/bills/${code}/join`, {
      method: "POST",
      body: JSON.stringify({ name }),
    }),

  scanReceipt: (photo: string, language: string | null) =>
    request<ReceiptScan>("/receipts/scan", {
      method: "POST",
      body: JSON.stringify({ photo, language }),
    }),

  createReceiptBill: (data: ReceiptBillCreate) =>
    request<BillOut & { host_token: string }>("/receipts", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  /** Claim items on a receipt. Pass participantId to change an earlier unpaid selection. */
  claimItems: (code: string, name: string, claims: ItemClaim[], participantId?: string) =>
    request<JoinResponse>(`/bills/${code}/join`, {
      method: "POST",
      body: JSON.stringify({ name, claims, participant_id: participantId }),
    }),

  /** Host only: drop an unpaid guest so others can claim their items. */
  releaseParticipant: (code: string, participantId: string, hostToken: string) =>
    request<void>(`/bills/${code}/participants/${participantId}`, {
      method: "DELETE",
      headers: { "X-Host-Token": hostToken },
    }),

  photoUrl: (code: string) => `${BASE}/bills/${code}/photo`,

  updateParticipantStatus: (code: string, participantId: string, status: string) =>
    request<ParticipantOut>(`/bills/${code}/participants/${participantId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),

  /** Ask the backend to check settlement via LUD-21. */
  verifyParticipant: (code: string, participantId: string) =>
    request<ParticipantOut>(`/bills/${code}/participants/${participantId}/verify`, {
      method: "POST",
    }),

  createDonation: (billShortCode: string, amountSats: number) =>
    request<{ checkout_url: string }>("/donations", {
      method: "POST",
      body: JSON.stringify({ bill_short_code: billShortCode, amount_sats: amountSats }),
    }),

  getStats: () => request<StatsOut>("/stats"),
};
