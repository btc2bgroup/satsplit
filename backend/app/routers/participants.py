import logging
import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, Request

logger = logging.getLogger(__name__)
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_session
from app.limiter import limiter
from app.models import Participant
from app.schemas import JoinRequest, JoinResponse, ParticipantOut, UpdateStatusRequest
from app.services import bill_service, receipt_service
from app.services.lnurl import LnurlError

router = APIRouter(prefix="/api")


@router.post("/bills/{short_code}/join", response_model=JoinResponse, status_code=201)
@limiter.limit(settings.rate_limit)
async def join_bill(request: Request, short_code: str, body: JoinRequest, session: AsyncSession = Depends(get_session)):
    bill = await bill_service.get_bill_by_code(session, short_code)
    if not bill:
        raise HTTPException(404, detail="Bill not found")
    try:
        if bill.items:
            participant = await receipt_service.join_receipt(
                session, bill, body.name, body.claims or [], body.participant_id
            )
        else:
            participant = await bill_service.join_bill(session, bill, body.name)
    except ValueError as e:
        logger.warning("Join bill %s failed: %s", short_code, e)
        raise HTTPException(400, detail=str(e))
    except LnurlError as e:
        logger.error("Join bill %s LNURL error: %s", short_code, e)
        raise HTTPException(422, detail=str(e))
    return JoinResponse(participant=ParticipantOut.model_validate(participant), bolt11_invoice=participant.bolt11_invoice)


@router.get("/bills/{short_code}/participants/{participant_id}", response_model=ParticipantOut)
@limiter.limit(settings.rate_limit)
async def get_participant(request: Request, short_code: str, participant_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    bill = await bill_service.get_bill_by_code(session, short_code)
    if not bill:
        raise HTTPException(404, detail="Bill not found")
    result = await session.execute(
        select(Participant).where(Participant.id == participant_id, Participant.bill_id == bill.id)
    )
    participant = result.scalar_one_or_none()
    if not participant:
        raise HTTPException(404, detail="Participant not found")
    return participant


@router.delete("/bills/{short_code}/participants/{participant_id}", status_code=204)
@limiter.limit(settings.rate_limit)
async def release_participant(
    request: Request,
    short_code: str,
    participant_id: uuid.UUID,
    x_host_token: str = Header(default=""),
    session: AsyncSession = Depends(get_session),
):
    """Drop an unpaid guest from a receipt so others can claim their items."""
    bill = await bill_service.get_bill_by_code(session, short_code)
    if not bill:
        raise HTTPException(404, detail="Bill not found")
    if not receipt_service.is_host(bill, x_host_token):
        raise HTTPException(403, detail="Only the host can do this")
    try:
        released = await receipt_service.release_participant(session, bill, participant_id)
    except ValueError as e:
        raise HTTPException(400, detail=str(e))
    except LnurlError as e:
        logger.warning("Release participant %s failed: %s", participant_id, e)
        raise HTTPException(422, detail=str(e))
    if not released:
        raise HTTPException(404, detail="Participant not found")


@router.patch("/bills/{short_code}/participants/{participant_id}/status", response_model=ParticipantOut)
@limiter.limit(settings.rate_limit)
async def update_participant_status(
    request: Request,
    short_code: str,
    participant_id: uuid.UUID,
    body: UpdateStatusRequest,
    session: AsyncSession = Depends(get_session),
):
    bill = await bill_service.get_bill_by_code(session, short_code)
    if not bill:
        raise HTTPException(404, detail="Bill not found")
    participant = await bill_service.update_participant_status(session, bill, participant_id, body.status)
    if not participant:
        raise HTTPException(404, detail="Participant not found")
    return participant


@router.post("/bills/{short_code}/participants/{participant_id}/verify", response_model=ParticipantOut)
@limiter.limit(settings.rate_limit)
async def verify_participant_payment(
    request: Request,
    short_code: str,
    participant_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
):
    """Check settlement of a participant's invoice via LUD-21."""
    bill = await bill_service.get_bill_by_code(session, short_code)
    if not bill:
        raise HTTPException(404, detail="Bill not found")
    try:
        participant = await bill_service.verify_participant_payment(session, bill, participant_id)
    except bill_service.VerifyUnsupported as e:
        raise HTTPException(409, detail=str(e))
    except LnurlError as e:
        logger.warning("Verify participant %s failed: %s", participant_id, e)
        raise HTTPException(422, detail=str(e))
    if not participant:
        raise HTTPException(404, detail="Participant not found")
    return participant
