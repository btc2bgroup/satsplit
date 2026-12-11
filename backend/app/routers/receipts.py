import logging

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_session
from app.limiter import limiter
from app.schemas import ReceiptBillCreate, ReceiptBillCreated, ReceiptScanOut, ReceiptScanRequest
from app.services import bill_service, receipt_scanner, receipt_service
from app.services.lnurl import LnurlError

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api")


@router.post("/receipts/scan", response_model=ReceiptScanOut)
@limiter.limit(settings.receipt_scan_rate_limit)
async def scan_receipt(request: Request, body: ReceiptScanRequest):
    """Read the items off a receipt photo. Nothing is stored."""
    try:
        return await receipt_scanner.scan_receipt(receipt_scanner.decode_photo(body.photo), body.language)
    except ValueError as e:
        raise HTTPException(400, detail=str(e))
    except receipt_scanner.UnreadableReceipt as e:
        raise HTTPException(422, detail=str(e))
    except receipt_scanner.ScannerUnavailable as e:
        raise HTTPException(503, detail=str(e))


@router.post("/receipts", response_model=ReceiptBillCreated, status_code=201)
@limiter.limit(settings.rate_limit)
async def create_receipt_bill(
    request: Request, body: ReceiptBillCreate, session: AsyncSession = Depends(get_session)
):
    try:
        photo = receipt_scanner.decode_photo(body.photo) if body.photo else None
        return await receipt_service.create_receipt_bill(session, body, photo)
    except (LnurlError, ValueError) as e:
        logger.warning("Receipt bill creation failed: %s", e)
        raise HTTPException(400, detail=str(e))


@router.get("/bills/{short_code}/photo")
@limiter.limit(settings.rate_limit)
async def get_receipt_photo(request: Request, short_code: str, session: AsyncSession = Depends(get_session)):
    bill = await bill_service.get_bill_by_code(session, short_code)
    photo = await receipt_service.get_photo(session, bill) if bill else None
    if photo is None:
        raise HTTPException(404, detail="Photo not found")
    return Response(
        photo,
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"},
    )
