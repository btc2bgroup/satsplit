# SatSplit

Split any bill and settle instantly over the Bitcoin Lightning Network.

## Architecture

- **Backend**: FastAPI + SQLAlchemy (async) + PostgreSQL
- **Frontend**: React + TypeScript + Tailwind CSS + Vite

## Quick Start

### With Docker Compose

```bash
docker compose up
```

- Frontend: http://localhost:3000
- Backend API: http://localhost:8001

### Local Development

**Backend:**

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
alembic upgrade head
uvicorn app.main:app --reload --port 8001
```

**Frontend:**

```bash
cd frontend
npm install
npm run dev
```

**Database:**

```bash
docker compose up db
```

## Configuration

Copy the example env file and fill in your values:

```bash
cp .env.example .env
```

All backend settings use the `GD_` env prefix (see `backend/app/config.py`).

| Variable | Description | Default |
|---|---|---|
| `GD_DATABASE_URL` | PostgreSQL connection string | `postgresql+asyncpg://postgres:postgres@localhost:5432/satsplit` |
| `GD_CORS_ORIGINS` | Allowed CORS origins (JSON array) | `["http://localhost:3000"]` |
| `GD_EXCHANGE_RATE_CACHE_TTL` | Exchange rate cache TTL in seconds | `60` |
| `GD_COINGECKO_BASE_URL` | CoinGecko API base URL | `https://api.coingecko.com/api/v3` |
| `GD_RATE_LIMIT` | API rate limit | `60/minute` |
| `GD_LNURL_VERIFY_ENABLED` | Enable LUD-21 payment verification | `true` |
| `GD_LNURL_VERIFY_TIMEOUT` | Timeout for verify requests in seconds | `10` |
| `GD_LNURL_VERIFY_MIN_INTERVAL` | Minimum seconds between verify checks per participant | `3` |
| `GD_ONEMIN_API_KEY` | [1min.AI](https://1min.ai) API key for reading receipt photos | (empty) |
| `GD_ANTHROPIC_API_KEY` | Claude API key, used when no 1min.AI key is set | (empty) |
| `GD_RECEIPT_MODEL` | Model that reads receipts | 1min.AI: `qwen3.7-flash`, Claude: `claude-opus-5-5` |
| `GD_RECEIPT_RETRY_MODEL` | Model for the second reading | 1min.AI: `us.anthropic.claude-haiku-5-5`, Claude: `claude-opus-5-5` |
| `GD_RECEIPT_SCAN_RATE_LIMIT` | Scans allowed per visitor IP | `10/hour` |
| `GD_BTCPAY_URL` | BTCPay Server base URL | (empty, donations disabled) |
| `GD_BTCPAY_API_KEY` | BTCPay Server API key | (empty) |
| `GD_BTCPAY_STORE_ID` | BTCPay Server store ID | (empty) |

### Splitting a receipt by item

At `/receipt` the host takes a photo of the receipt, checks the items that were read from it, adds
a tip and shares the link. Guests tick what they had and pay for exactly that. Several units can be
divided between guests, and one item can be split between people. Tax, service and tip are shared
in proportion to what each person ordered.

- **Reading** is done through 1min.AI or Claude directly, depending on which key is set. If the
  reply is unusable or the items do not add up to the printed total, the photo is read once more by
  the retry model, and any remaining difference is shown to the host. Scans can cost API credit and
  the endpoint is public, so limit what the key can spend. Without a key the host types the items
  in. 1min.AI lists its image-capable models and their credit costs at
  <https://api.1min.ai/models?feature=UNIFY_CHAT_WITH_AI>.
- **Claims are checked on the server** under a row lock, so an item cannot be sold twice. A guest
  can change their selection until they pay, and the host can release the items of someone who
  never does.
- **Photos** are shrunk and stripped of metadata in the browser, sent to the configured AI provider
  for reading, and stored with the bill. Anyone with the link can see the photo. 1min.AI passes
  the photo on to the model's maker and does not document how long it keeps uploads.

### Payment verification (LUD-21)

When an invoice is fetched, the LNURL-pay callback may return a
[LUD-21](https://github.com/lnurl/luds/blob/luds/21.md) `verify` URL. SatSplit stores it and
uses it to confirm settlement directly with the recipient's own wallet — no node access
required. The bill owner sees each share flip to **Paid ✓ verified** on its own, and the payer
gets a "Payment received" confirmation without leaving the page.

Not every wallet implements LUD-21. Participants whose invoice carries no usable verify URL
keep the manual Mark Paid / Mark Unpaid toggle, and the UI says so.

Verify URLs come from a third party, so before the backend fetches one it must be HTTPS, live
on the same domain as the LNURL callback, and resolve to a publicly routable address. URLs that
fail those checks are discarded and the participant falls back to the manual toggle.

Set `GD_LNURL_VERIFY_ENABLED=false` to turn the feature off entirely.

### Donations via BTCPay Server

To enable the optional donation feature, configure all three `GD_BTCPAY_*` variables. When set, users see a "I want to support this project" toggle on the bill creation form with preset amounts (21 / 210 / 2100 sats). After creating a bill, the user is redirected to BTCPay checkout and back to the bill page upon completion.

## Database Migrations

```bash
cd backend
alembic upgrade head
```

## Tests

**Backend:**

```bash
cd backend
pytest
```

**Frontend:**

```bash
cd frontend
npm test
```

## API Endpoints

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/bills` | Create a new bill |
| `GET` | `/api/bills/:code` | Get bill by short code |
| `GET` | `/api/bills/:code/status` | Get bill join/payment status |
| `POST` | `/api/bills/:code/join` | Join a bill as participant |
| `PATCH` | `/api/bills/:code/participants/:id/status` | Update participant status |
| `POST` | `/api/bills/:code/participants/:id/verify` | Check payment settlement via LUD-21 |
| `DELETE` | `/api/bills/:code/participants/:id` | Release an unpaid guest's items (host only, `X-Host-Token`) |
| `POST` | `/api/receipts/scan` | Read the items off a receipt photo |
| `POST` | `/api/receipts` | Create a bill from receipt items |
| `GET` | `/api/bills/:code/photo` | Get the receipt photo |
| `POST` | `/api/donations` | Create a BTCPay donation invoice |
| `GET` | `/api/exchange-rate` | Get current BTC exchange rate |
