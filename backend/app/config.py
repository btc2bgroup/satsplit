from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/satsplit"
    cors_origins: list[str] = ["http://localhost:3000"]
    exchange_rate_cache_ttl: int = 60
    coingecko_base_url: str = "https://api.coingecko.com/api/v3"
    rate_limit: str = "60/minute"
    lnurl_verify_enabled: bool = True
    lnurl_verify_timeout: int = 10
    lnurl_verify_min_interval: int = 3
    # Receipt scanning, through 1min.AI or Claude directly (1min.AI wins if both are set).
    # Without a key, hosts can still type the items in by hand.
    onemin_api_key: str = ""
    onemin_base_url: str = "https://api.1min.ai"
    anthropic_api_key: str = ""
    # Empty picks the provider's default, see receipt_scanner.DEFAULT_MODELS.
    receipt_model: str = ""
    # Reads the photo again when the first reading is unusable or does not add up.
    receipt_retry_model: str = ""
    receipt_scan_rate_limit: str = "10/hour"
    btcpay_url: str = ""
    btcpay_api_key: str = ""
    btcpay_store_id: str = ""

    model_config = {"env_prefix": "GD_"}


settings = Settings()
