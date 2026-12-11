"""Receipt bills: the host lists the items, guests claim and pay for what they had."""

import secrets
import uuid
from decimal import ROUND_HALF_UP, Decimal
from fractions import Fraction

import shortuuid
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Bill, BillItem, ItemClaim, Participant, ReceiptPhoto
from app.schemas import ItemClaimIn, ReceiptBillCreate
from app.services import bill_service, exchange, lnurl

ZERO_DECIMAL_CURRENCIES = {"SATS", "JPY", "KRW"}


def round_money(value: Fraction, currency: str) -> Decimal:
    step = Decimal(1) if currency.upper() in ZERO_DECIMAL_CURRENCIES else Decimal("0.01")
    exact = Decimal(value.numerator) / Decimal(value.denominator)
    return exact.quantize(step, rounding=ROUND_HALF_UP)


def share_of_bill(bill: Bill, claims: list[ItemClaimIn]) -> Decimal:
    """What these claims cost, including a proportional part of charges and tip."""
    items = {item.id: item for item in bill.items}
    ordered = sum(
        (
            Fraction(items[c.item_id].total_price) * Fraction(c.quantity, c.split_between * items[c.item_id].quantity)
            for c in claims
        ),
        Fraction(0),
    )
    subtotal = sum((Fraction(item.total_price) for item in bill.items), Fraction(0))
    return round_money(ordered * Fraction(bill.amount) / subtotal, bill.currency)


async def create_receipt_bill(session: AsyncSession, data: ReceiptBillCreate, photo: bytes | None) -> Bill:
    total = sum((item.total_price for item in data.items), Decimal(0)) + data.charges + data.tip
    if total <= 0:
        raise ValueError("The receipt total must be more than zero")

    lnurl_data = await lnurl.resolve_lightning_address(data.lightning_address)
    total_msats = await exchange.fiat_to_msats(float(total), data.currency)
    if total_msats < lnurl_data["min_sendable"]:
        raise ValueError(
            f"The receipt total ({total_msats // 1000} sats) is below the minimum sendable amount "
            f"({lnurl_data['min_sendable'] // 1000} sats) for this lightning address"
        )

    bill = Bill(
        id=uuid.uuid4(),
        short_code=shortuuid.ShortUUID().random(length=8),
        amount=total,
        currency=data.currency.upper(),
        num_people=None,
        charges=data.charges,
        tip=data.tip,
        host_token=secrets.token_urlsafe(32),
        has_photo=photo is not None,
        lightning_address=data.lightning_address,
        description=data.description,
    )
    session.add(bill)
    # The photo has no ORM relationship to order the inserts by.
    await session.flush()
    session.add_all(
        BillItem(
            bill_id=bill.id,
            position=position,
            name=item.name,
            original_name=item.original_name,
            quantity=item.quantity,
            total_price=item.total_price,
        )
        for position, item in enumerate(data.items)
    )
    if photo is not None:
        session.add(ReceiptPhoto(bill_id=bill.id, data=photo))
    await session.commit()
    await session.refresh(bill)
    return bill


async def get_photo(session: AsyncSession, bill: Bill) -> bytes | None:
    result = await session.execute(select(ReceiptPhoto.data).where(ReceiptPhoto.bill_id == bill.id))
    return result.scalar_one_or_none()


async def join_receipt(
    session: AsyncSession,
    bill: Bill,
    name: str,
    claims: list[ItemClaimIn],
    participant_id: uuid.UUID | None = None,
) -> Participant:
    """Claim items and get an invoice for them.

    A guest who passes their own participant_id replaces their earlier unpaid selection.
    """
    name = name.strip()
    if not name:
        raise ValueError("Please enter your name")
    _validate_claims(bill, claims)

    existing = next((p for p in bill.participants if p.id == participant_id), None)
    await _check_name(session, bill, name, existing)

    if existing:
        if existing.status == "paid":
            raise ValueError("You have already paid")
        if existing.name == name and _claim_set(existing.claims) == _claim_set(claims):
            return existing
        await _ensure_unpaid(session, bill, existing)

    await _check_available(session, bill, claims, existing)

    share_fiat = share_of_bill(bill, claims)
    if share_fiat <= 0:
        raise ValueError("Your share is too small to pay")
    share_msats = await exchange.fiat_to_msats(float(share_fiat), bill.currency)
    invoice = await bill_service.request_invoice(bill, name, share_msats)

    # Another guest may have claimed the same item or name while the invoice was being fetched.
    # Take the lock only now, so no lock is held across calls to the wallet.
    await session.execute(select(Bill.id).where(Bill.id == bill.id).with_for_update())
    try:
        await _check_name(session, bill, name, existing)
        await _check_available(session, bill, claims, existing)
        if existing:
            await _recheck_status(session, existing)
    except ValueError:
        await session.rollback()
        raise

    if existing:
        participant = existing
        participant.claims.clear()
        await session.flush()
        participant.last_verify_check_at = None
    else:
        participant = Participant(id=uuid.uuid4(), bill_id=bill.id)
        session.add(participant)

    participant.name = name
    participant.share_amount_fiat = share_fiat
    for column, value in invoice.items():
        setattr(participant, column, value)
    new_claims = [ItemClaim(participant_id=participant.id, **c.model_dump()) for c in claims]
    if existing:
        participant.claims.extend(new_claims)
    else:
        participant.claims = new_claims
    await session.commit()
    await session.refresh(participant)
    return participant


def is_host(bill: Bill, token: str) -> bool:
    return bill.host_token is not None and secrets.compare_digest(bill.host_token.encode(), token.encode())


async def release_participant(session: AsyncSession, bill: Bill, participant_id: uuid.UUID) -> bool:
    """Remove an unpaid guest, making their items available again."""
    participant = await bill_service.get_participant(session, bill, participant_id)
    if not participant:
        return False
    if participant.status == "paid":
        raise ValueError(f"'{participant.name}' has already paid")
    await _ensure_unpaid(session, bill, participant)
    await session.delete(participant)
    await session.commit()
    return True


def _claim_set(claims) -> set[tuple]:
    return {(c.item_id, c.quantity, c.split_between) for c in claims}


def _validate_claims(bill: Bill, claims: list[ItemClaimIn]) -> None:
    if not claims:
        raise ValueError("Select at least one item")
    items = {item.id: item for item in bill.items}
    if len({c.item_id for c in claims}) != len(claims):
        raise ValueError("Each item can only be selected once")
    for claim in claims:
        item = items.get(claim.item_id)
        if not item:
            raise ValueError("One of the selected items is not on this receipt")
        if claim.quantity > item.quantity:
            raise ValueError(f"There are only {item.quantity} of '{item.name}' on this receipt")


async def _check_name(session: AsyncSession, bill: Bill, name: str, exclude: Participant | None) -> None:
    query = select(Participant.name).where(
        Participant.bill_id == bill.id, func.lower(Participant.name) == name.lower()
    )
    if exclude:
        query = query.where(Participant.id != exclude.id)
    taken = (await session.execute(query.limit(1))).scalar_one_or_none()
    if taken:
        raise ValueError(f"Someone already joined as '{taken}'. Please use a different name.")


async def _check_available(
    session: AsyncSession, bill: Bill, claims: list[ItemClaimIn], exclude: Participant | None
) -> None:
    """Reads claims from the database rather than `bill`, which may be stale."""
    query = (
        select(ItemClaim.item_id, ItemClaim.quantity, ItemClaim.split_between)
        .join(BillItem, BillItem.id == ItemClaim.item_id)
        .where(BillItem.bill_id == bill.id)
    )
    if exclude:
        query = query.where(ItemClaim.participant_id != exclude.id)

    taken: dict[uuid.UUID, Fraction] = {}
    for item_id, quantity, split_between in (await session.execute(query)).all():
        taken[item_id] = taken.get(item_id, Fraction(0)) + Fraction(quantity, split_between)

    items = {item.id: item for item in bill.items}
    for claim in claims:
        item = items[claim.item_id]
        if taken.get(item.id, Fraction(0)) + Fraction(claim.quantity, claim.split_between) > item.quantity:
            raise ValueError(f"Someone else just claimed '{item.name}'. Please check your selection.")


async def _recheck_status(session: AsyncSession, participant: Participant) -> None:
    result = await session.execute(select(Participant.status).where(Participant.id == participant.id))
    status = result.scalar_one_or_none()
    if status is None:
        raise ValueError("Your selection was removed by the host. Please reload and choose again.")
    if status == "paid":
        raise ValueError("You have already paid")


async def _ensure_unpaid(session: AsyncSession, bill: Bill, participant: Participant) -> None:
    """Ask the wallet before discarding an invoice that may have just been paid."""
    if not participant.verify_url:
        return
    try:
        checked = await bill_service.verify_participant_payment(session, bill, participant.id)
    except bill_service.VerifyUnsupported:
        return
    if checked and checked.status == "paid":
        raise ValueError(f"'{participant.name}' has already paid")
