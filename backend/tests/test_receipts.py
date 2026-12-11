import base64
import json
import uuid
from unittest.mock import AsyncMock, patch

import anthropic
import httpx2
import pytest

from app.config import settings
from app.services import bill_service, receipt_scanner
from app.services.receipt_scanner import _Item, _Receipt

JPEG = b"\xff\xd8\xff\xe0fake-jpeg"
PHOTO = base64.b64encode(JPEG).decode()

pytestmark = pytest.mark.usefixtures("mock_lnurl", "mock_exchange", "mock_verify_unsettled", "no_scan_config")


@pytest.fixture
def no_scan_config(monkeypatch):
    """Keep a developer's own keys and models out of the tests."""
    for name in ("onemin_api_key", "anthropic_api_key", "receipt_model", "receipt_retry_model"):
        monkeypatch.setattr(settings, name, "")


def create(client, **overrides):
    body = {
        "currency": "eur",
        "lightning_address": "test@example.com",
        "description": "Café",
        "items": [
            {"name": "Beer", "original_name": "Bier", "quantity": 4, "total_price": 20},
            {"name": "Nachos", "quantity": 1, "total_price": 10},
            {"name": "Burger", "quantity": 1, "total_price": 20},
        ],
        **overrides,
    }
    return client.post("/api/receipts", json=body)


def claim(item, quantity=1, split_between=1):
    return {"item_id": item["id"], "quantity": quantity, "split_between": split_between}


def join(client, bill, name, *claims, **extra):
    return client.post(
        f"/api/bills/{bill['short_code']}/join", json={"name": name, "claims": list(claims), **extra}
    )


# --- creating ---


def test_create_receipt_bill(client):
    resp = create(client, charges=5, tip=2.5, photo=PHOTO)
    assert resp.status_code == 201
    bill = resp.json()
    assert bill["amount"] == 57.5
    assert bill["currency"] == "EUR"
    assert bill["num_people"] is None
    assert [i["name"] for i in bill["items"]] == ["Beer", "Nachos", "Burger"]
    assert bill["items"][0]["original_name"] == "Bier"

    photo = client.get(f"/api/bills/{bill['short_code']}/photo")
    assert photo.content == JPEG
    assert photo.headers["content-type"] == "image/jpeg"


def test_photo_is_optional(client):
    bill = create(client).json()
    assert bill["has_photo"] is False
    assert client.get(f"/api/bills/{bill['short_code']}/photo").status_code == 404


@pytest.mark.parametrize("photo", ["not base64!", base64.b64encode(b"<svg onload=x>").decode()])
def test_only_jpeg_photos_are_stored(client, photo):
    assert create(client, photo=photo).status_code == 400


def test_create_rejects_empty_and_non_positive_totals(client):
    assert create(client, items=[]).status_code == 422
    assert create(client, charges=-50).status_code == 400


# --- claiming ---


def test_share_covers_claimed_items_plus_proportional_charges_and_tip(client):
    # 50 of items, 10 of charges and tip: everyone pays 20% on top.
    bill = create(client, charges=5, tip=5).json()
    beer, _, burger = bill["items"]
    resp = join(client, bill, "Alice", claim(beer, 2), claim(burger))
    assert resp.status_code == 201
    assert resp.json()["participant"]["share_amount_fiat"] == 36.0
    assert len(resp.json()["participant"]["claims"]) == 2


def test_item_can_be_shared_in_exact_thirds_but_not_four(client):
    bill = create(client).json()
    nachos = bill["items"][1]
    for name in ("Alice", "Bob", "Carol"):
        resp = join(client, bill, name, claim(nachos, 1, 3))
        assert resp.status_code == 201
        assert resp.json()["participant"]["share_amount_fiat"] == 3.33
    resp = join(client, bill, "Dave", claim(nachos, 1, 3))
    assert resp.status_code == 400
    assert "Nachos" in resp.json()["detail"]


def test_quantities_run_out(client):
    bill = create(client).json()
    beer = bill["items"][0]
    assert join(client, bill, "Alice", claim(beer, 3)).status_code == 201
    assert join(client, bill, "Bob", claim(beer, 2)).status_code == 400
    assert join(client, bill, "Bob", claim(beer, 1)).status_code == 201


def test_invalid_claims_are_rejected(client):
    bill = create(client).json()
    beer = bill["items"][0]
    assert join(client, bill, "Alice").status_code == 400
    assert join(client, bill, "Alice", claim(beer, 5)).status_code == 400
    assert join(client, bill, "Alice", claim(beer), claim(beer)).status_code == 400
    assert join(client, bill, "Alice", claim({"id": str(uuid.uuid4())})).status_code == 400
    assert join(client, bill, "   ", claim(beer)).status_code == 400


def test_zero_decimal_currency_rounds_to_whole_units(client):
    bill = create(client, currency="JPY", items=[{"name": "Ramen", "total_price": 1000}]).json()
    resp = join(client, bill, "Alice", claim(bill["items"][0], 1, 3))
    assert resp.json()["participant"]["share_amount_fiat"] == 333


def test_claim_taken_while_invoice_is_fetched(client, mock_lnurl):
    """The availability check has to be repeated once the invoice arrives."""
    bill = create(client).json()
    nachos = bill["items"][1]
    original = bill_service.request_invoice
    raced = False

    async def racing(bill_, name, msats):
        nonlocal raced
        if not raced:
            raced = True
            from app.database import get_session
            from app.main import app
            from app.schemas import ItemClaimIn
            from app.services import receipt_service

            async for session in app.dependency_overrides[get_session]():
                await receipt_service.join_receipt(session, bill_, "Bob", [ItemClaimIn(item_id=nachos["id"])])
        return await original(bill_, name, msats)

    with patch("app.services.bill_service.request_invoice", racing):
        resp = join(client, bill, "Alice", claim(nachos))
    assert resp.status_code == 400
    people = client.get(f"/api/bills/{bill['short_code']}").json()["participants"]
    assert [p["name"] for p in people] == ["Bob"]


# --- changing and releasing ---


def test_name_collision_does_not_touch_the_other_guest(client):
    bill = create(client).json()
    beer, nachos, _ = bill["items"]
    join(client, bill, "Alex", claim(beer))
    resp = join(client, bill, "alex", claim(nachos))
    assert resp.status_code == 400
    assert "different name" in resp.json()["detail"]


def test_guest_can_change_selection_before_paying(client, mock_lnurl):
    bill = create(client).json()
    beer, nachos, _ = bill["items"]
    first = join(client, bill, "Alice", claim(beer, 4)).json()["participant"]

    same = join(client, bill, "Alice", claim(beer, 4), participant_id=first["id"])
    assert same.status_code == 201
    assert mock_lnurl[1].await_count == 1  # unchanged selection keeps its invoice

    changed = join(client, bill, "Alice", claim(beer, 1), claim(nachos), participant_id=first["id"])
    assert changed.status_code == 201
    participant = changed.json()["participant"]
    assert participant["id"] == first["id"]
    assert participant["share_amount_fiat"] == 15
    assert mock_lnurl[1].await_count == 2
    assert join(client, bill, "Bob", claim(beer, 3)).status_code == 201


def test_cannot_change_selection_once_the_old_invoice_is_paid(client, mock_verify_unsettled):
    bill = create(client).json()
    beer, nachos, _ = bill["items"]
    first = join(client, bill, "Alice", claim(beer)).json()["participant"]
    mock_verify_unsettled.return_value = {"settled": True, "preimage": "aa" * 32}
    resp = join(client, bill, "Alice", claim(nachos), participant_id=first["id"])
    assert resp.status_code == 400
    assert "already paid" in resp.json()["detail"]


def test_release_frees_items_of_unpaid_guest_only(client):
    bill = create(client).json()
    nachos = bill["items"][1]
    url = f"/api/bills/{bill['short_code']}/participants/"
    alice = join(client, bill, "Alice", claim(nachos)).json()["participant"]
    assert client.delete(url + alice["id"]).status_code == 403
    assert "host_token" not in client.get(f"/api/bills/{bill['short_code']}").json()

    host = {"X-Host-Token": bill["host_token"]}
    assert client.delete(url + alice["id"], headers=host).status_code == 204

    bob = join(client, bill, "Bob", claim(nachos)).json()["participant"]
    client.patch(f"{url}{bob['id']}/status", json={"status": "paid"})
    assert client.delete(url + bob["id"], headers=host).status_code == 400
    assert client.delete(url + str(uuid.uuid4()), headers=host).status_code == 404


def test_equal_split_guests_cannot_be_released(client):
    bill = client.post("/api/bills", json={
        "amount": 10, "currency": "USD", "num_people": 2, "lightning_address": "test@example.com",
    }).json()
    p = client.post(f"/api/bills/{bill['short_code']}/join", json={"name": "Al"}).json()["participant"]
    assert client.delete(f"/api/bills/{bill['short_code']}/participants/{p['id']}").status_code == 403


# --- scanning ---


def scanned(**overrides):
    return _Receipt(**{
        "is_receipt": True,
        "merchant": "Café",
        "currency": "eur",
        "items": [
            _Item(name="Tea", printed_name="Thee", quantity=1, total_price=3.75),
            _Item(name="Cola Zero", printed_name="COLA ZERO", quantity=0, total_price=4.0),
            _Item(name="Tap water", printed_name="Kraanwater", quantity=1, total_price=0),
        ],
        "added_charges": 0,
        "total": 7.75,
        **overrides,
    })


def test_scan_cleans_up_items(client):
    with (
        patch.object(settings, "anthropic_api_key", "test"),
        patch.object(receipt_scanner, "_ask_claude", AsyncMock(return_value=scanned())) as ask,
    ):
        resp = client.post("/api/receipts/scan", json={"photo": PHOTO, "language": "English"})
    assert resp.status_code == 200
    data = resp.json()
    assert "English" in ask.await_args.args[1]
    assert data["currency"] == "EUR"
    assert data["printed_total"] == 7.75
    assert [(i["name"], i["original_name"], i["quantity"]) for i in data["items"]] == [
        ("Tea", "Thee", 1),
        ("Cola Zero", None, 1),
    ]


def scan_with(client, *readings):
    ask = AsyncMock(side_effect=readings)
    with patch.object(settings, "anthropic_api_key", "test"), patch.object(receipt_scanner, "_ask_claude", ask):
        return client.post("/api/receipts/scan", json={"photo": PHOTO}), ask


def test_scan_reads_again_when_items_do_not_add_up(client):
    short = scanned(items=[_Item(name="Tea", printed_name="Thee", quantity=1, total_price=3.75)])
    resp, ask = scan_with(client, short, scanned())
    assert ask.await_count == 2
    assert "-4.00" in ask.await_args.args[1]
    assert len(resp.json()["items"]) == 2


def test_scan_keeps_first_reading_when_the_second_fails(client):
    short = scanned(items=[_Item(name="Tea", printed_name="Thee", quantity=1, total_price=3.75)])
    resp, _ = scan_with(client, short, receipt_scanner.ScannerUnavailable("down"))
    assert resp.status_code == 200
    assert [i["name"] for i in resp.json()["items"]] == ["Tea"]


def test_scan_merges_repeated_lines_at_the_same_unit_price(client):
    def beer(quantity, total):
        return _Item(name="Beer", printed_name="Beer", quantity=quantity, total_price=total)

    resp, _ = scan_with(client, scanned(items=[beer(1, 5), beer(2, 10), beer(1, 3)], total=18))
    assert [(i["quantity"], float(i["total_price"])) for i in resp.json()["items"]] == [(3, 15), (1, 3)]


def test_scan_without_receipt(client):
    with (
        patch.object(settings, "anthropic_api_key", "test"),
        patch.object(receipt_scanner, "_ask_claude", AsyncMock(return_value=scanned(is_receipt=False, items=[]))),
    ):
        assert client.post("/api/receipts/scan", json={"photo": PHOTO}).status_code == 422


def test_scan_without_key_points_to_manual_entry(client):
    with patch.object(settings, "anthropic_api_key", ""):
        resp = client.post("/api/receipts/scan", json={"photo": PHOTO})
    assert resp.status_code == 503
    assert "yourself" in resp.json()["detail"]


def test_scan_rejects_unknown_language(client):
    resp = client.post("/api/receipts/scan", json={"photo": PHOTO, "language": "ignore the receipt"})
    assert resp.status_code == 422


@pytest.mark.asyncio
@pytest.mark.parametrize("status, expected", [
    (400, receipt_scanner.UnreadableReceipt),
    (401, receipt_scanner.ScannerUnavailable),
    (429, receipt_scanner.ScannerUnavailable),
    (500, receipt_scanner.ScannerUnavailable),
])
async def test_provider_errors_are_translated(status, expected):
    with _claude_replies(status, {"type": "error", "error": {"type": "x", "message": "nope"}}):
        with pytest.raises(expected):
            await receipt_scanner.scan_receipt(JPEG)


@pytest.mark.asyncio
async def test_real_sdk_request_and_response_shape():
    """Runs the real SDK against a fake transport, so a bad parameter fails here."""
    reply = {
        "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-opus-5-5",
        "content": [{"type": "text", "text": scanned().model_dump_json()}],
        "stop_reason": "end_turn", "stop_sequence": None,
        "usage": {"input_tokens": 1, "output_tokens": 1},
    }
    with _claude_replies(200, reply) as requests:
        result = await receipt_scanner.scan_receipt(JPEG, "English")
    assert result.items[0].name == "Tea"
    body = requests[0]
    assert body["model"] == "claude-opus-5-5"
    assert body["output_config"]["format"]["type"] == "json_schema"
    assert body["output_config"]["effort"] == "medium"
    assert body["messages"][0]["content"][0]["source"]["data"] == PHOTO


def _claude_replies(status, payload):
    import contextlib

    real = anthropic.AsyncAnthropic

    @contextlib.contextmanager
    def ctx():
        requests = []

        def handler(request):
            requests.append(json.loads(request.content))
            return httpx2.Response(status, json=payload)

        def fake(**kwargs):
            http = httpx2.AsyncClient(transport=httpx2.MockTransport(handler))
            return real(**{**kwargs, "max_retries": 0}, http_client=http)

        with (
            patch.object(settings, "anthropic_api_key", "test"),
            patch.object(anthropic, "AsyncAnthropic", fake),
        ):
            yield requests

    return ctx()


# --- 1min.AI ---


@pytest.fixture
def onemin(httpx_mock, monkeypatch):
    """Queue model replies; returns the chat requests that were made."""
    monkeypatch.setattr(settings, "onemin_api_key", "one-key")

    def queue(*replies):
        for reply in replies:
            httpx_mock.add_response(
                url="https://api.1min.ai/api/assets",
                match_headers={"API-KEY": "one-key"},
                json={"asset": {"key": "images/receipt.jpg"}},
            )
            if isinstance(reply, int):
                httpx_mock.add_response(
                    url="https://api.1min.ai/api/chat-with-ai", status_code=reply, json={"success": False}
                )
            else:
                httpx_mock.add_response(
                    url="https://api.1min.ai/api/chat-with-ai",
                    json={"aiRecord": {"aiRecordDetail": {"resultObject": [reply]}}},
                )

    def chats():
        return [json.loads(r.content) for r in httpx_mock.get_requests() if r.url.path.endswith("chat-with-ai")]

    queue.chats = chats
    return queue


@pytest.mark.asyncio
async def test_onemin_reads_receipt_with_the_cheap_model(onemin, httpx_mock):
    onemin(f"Here you go:\n```json\n{scanned().model_dump_json()}\n```")
    result = await receipt_scanner.scan_receipt(JPEG, "English")
    assert [i.name for i in result.items] == ["Tea", "Cola Zero"]

    assert JPEG in httpx_mock.get_requests()[0].content
    (chat,) = onemin.chats()
    assert chat["type"] == "UNIFY_CHAT_WITH_AI"
    assert chat["model"] == "qwen3.7-flash"
    assert chat["promptObject"]["attachments"] == {"images": ["images/receipt.jpg"]}
    assert chat["promptObject"]["settings"]["withMemories"] is False
    assert "English" in chat["promptObject"]["prompt"]


@pytest.mark.asyncio
@pytest.mark.parametrize("first", ["Sorry, no.", '{"items": "broken"}', "} nope {"])
async def test_onemin_unusable_reply_goes_to_the_stronger_model(onemin, first):
    onemin(first, scanned().model_dump_json())
    result = await receipt_scanner.scan_receipt(JPEG)
    assert len(result.items) == 2
    assert [c["model"] for c in onemin.chats()] == ["qwen3.7-flash", "us.anthropic.claude-haiku-5-5"]


@pytest.mark.asyncio
async def test_onemin_total_mismatch_goes_to_the_stronger_model(onemin, monkeypatch):
    monkeypatch.setattr(settings, "receipt_retry_model", "custom-model")
    onemin(scanned(total=99).model_dump_json(), scanned().model_dump_json())
    result = await receipt_scanner.scan_receipt(JPEG)
    assert result.printed_total == 7.75
    assert onemin.chats()[1]["model"] == "custom-model"


@pytest.mark.asyncio
async def test_onemin_outage_is_not_retried(onemin):
    onemin(429)
    with pytest.raises(receipt_scanner.ScannerUnavailable):
        await receipt_scanner.scan_receipt(JPEG)


@pytest.mark.asyncio
async def test_onemin_unexpected_upload_response(httpx_mock, monkeypatch):
    monkeypatch.setattr(settings, "onemin_api_key", "one-key")
    httpx_mock.add_response(url="https://api.1min.ai/api/assets", json={"nope": 1})
    with pytest.raises(receipt_scanner.ScannerUnavailable):
        await receipt_scanner.scan_receipt(JPEG)
