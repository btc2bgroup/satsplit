import uuid
from datetime import datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, field_validator


class BillCreate(BaseModel):
    amount: float = Field(gt=0)
    currency: str = Field(max_length=4)
    num_people: int = Field(ge=2, le=100)
    lightning_address: str = Field(max_length=320)
    description: str | None = Field(None, max_length=256)
    participant_names: list[str] | None = Field(None, max_length=100)

    @field_validator("participant_names")
    @classmethod
    def validate_participant_names(cls, v: list[str] | None) -> list[str] | None:
        if v is not None:
            for name in v:
                if len(name) > 100:
                    raise ValueError("Participant name must be 100 characters or less")
        return v


# Enough for a 2400px JPEG; base64 adds a third.
MAX_PHOTO_BASE64_CHARS = 6 * 1024 * 1024

ReceiptLanguage = Literal[
    "English", "Dutch", "German", "French", "Spanish", "Portuguese", "Italian",
    "Hungarian", "Japanese", "Korean", "Chinese", "Thai",
]


class ReceiptScanRequest(BaseModel):
    photo: str = Field(min_length=1, max_length=MAX_PHOTO_BASE64_CHARS)
    language: ReceiptLanguage | None = None


class ReceiptItemIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    original_name: str | None = Field(None, max_length=200)
    quantity: int = Field(1, ge=1, le=999)
    total_price: Decimal = Field(gt=0, le=1_000_000_000, decimal_places=2)


class ReceiptScanOut(BaseModel):
    merchant: str | None
    currency: str | None
    items: list[ReceiptItemIn]
    charges: float
    # Total printed on the receipt, so the host can be warned when the items do not add up.
    printed_total: float | None


class ReceiptBillCreate(BaseModel):
    currency: str = Field(min_length=1, max_length=4)
    lightning_address: str = Field(max_length=320)
    description: str | None = Field(None, max_length=256)
    items: list[ReceiptItemIn] = Field(min_length=1, max_length=200)
    charges: Decimal = Field(Decimal(0), ge=-1_000_000_000, le=1_000_000_000, decimal_places=2)
    tip: Decimal = Field(Decimal(0), ge=0, le=1_000_000_000, decimal_places=2)
    photo: str | None = Field(None, max_length=MAX_PHOTO_BASE64_CHARS)


class BillItemOut(BaseModel):
    id: uuid.UUID
    name: str
    original_name: str | None
    quantity: int
    total_price: float

    model_config = {"from_attributes": True}


class ItemClaimOut(BaseModel):
    item_id: uuid.UUID
    quantity: int
    split_between: int

    model_config = {"from_attributes": True}


class ItemClaimIn(BaseModel):
    item_id: uuid.UUID
    quantity: int = Field(1, ge=1, le=999)
    split_between: int = Field(1, ge=1, le=100)


class ParticipantOut(BaseModel):
    id: uuid.UUID
    name: str
    share_amount_msats: int
    share_amount_fiat: float
    status: str
    bolt11_invoice: str | None = None
    payment_hash: str | None = None
    verifiable: bool = False
    verified: bool = False
    preimage: str | None = None
    claims: list[ItemClaimOut] = []
    created_at: datetime

    model_config = {"from_attributes": True}


class BillOut(BaseModel):
    id: uuid.UUID
    short_code: str
    amount: float
    currency: str
    num_people: int | None
    lightning_address: str
    description: str | None
    charges: float = 0
    tip: float = 0
    has_photo: bool = False
    items: list[BillItemOut] = []
    participant_names: list[str] | None = None
    created_at: datetime
    participants: list[ParticipantOut]

    model_config = {"from_attributes": True}


class ReceiptBillCreated(BillOut):
    host_token: str


class BillStatus(BaseModel):
    short_code: str
    num_people: int | None
    joined: int
    paid: int


class JoinRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    # Receipt bills only.
    claims: list[ItemClaimIn] | None = Field(None, max_length=200)
    # Sent by a returning guest to change their own unpaid selection.
    participant_id: uuid.UUID | None = None


class JoinResponse(BaseModel):
    participant: ParticipantOut
    bolt11_invoice: str


class UpdateStatusRequest(BaseModel):
    status: Literal["paid", "invoice_created"]


class ExchangeRateOut(BaseModel):
    currency: str
    btc_price: float
