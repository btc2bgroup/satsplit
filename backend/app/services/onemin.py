"""Minimal 1min.AI client: ask a model one question about one image.

API reference: https://docs.1min.ai/docs/api/chat-with-ai-api
"""

import httpx

from app.config import settings


class OneMinError(Exception):
    pass


async def ask_about_image(image: bytes, prompt: str, model: str, timeout: float) -> str:
    try:
        async with httpx.AsyncClient(
            base_url=settings.onemin_base_url, headers={"API-KEY": settings.onemin_api_key}, timeout=timeout
        ) as client:
            # Chat only accepts images by reference, so the photo is uploaded first.
            upload = await client.post("/api/assets", files={"asset": ("receipt.jpg", image, "image/jpeg")})
            upload.raise_for_status()
            image_key = upload.json()["asset"]["key"]

            reply = await client.post(
                "/api/chat-with-ai",
                json={
                    "type": "UNIFY_CHAT_WITH_AI",
                    "model": model,
                    "promptObject": {
                        "prompt": prompt,
                        "attachments": {"images": [image_key]},
                        # All visitors share one 1min.AI account. Memory must stay off, or one
                        # group's receipt could leak into another's.
                        "settings": {"withMemories": False, "webSearchSettings": {"webSearch": False}},
                    },
                },
            )
            reply.raise_for_status()
            return "".join(reply.json()["aiRecord"]["aiRecordDetail"]["resultObject"])
    except httpx.HTTPStatusError as e:
        raise OneMinError(f"{e.request.url.path} returned {e.response.status_code}: {e.response.text[:300]}")
    except httpx.RequestError as e:
        raise OneMinError(f"request failed: {e!r}")
    except (ValueError, KeyError, TypeError) as e:
        raise OneMinError(f"unexpected response: {e!r}")
