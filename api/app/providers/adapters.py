import asyncio
import time
from typing import List, Optional

import httpx

from app.core.config import Settings, get_settings
from app.providers.base import (
    DeterministicDemoEmbeddingProvider,
    DeterministicDemoGenerationProvider,
    EmbeddingProvider,
    GenerationProvider,
    GenerationResult,
    ProviderConfigError,
    ProviderUnavailableError,
)


class _OpenAICompatibleChatProvider(GenerationProvider):
    def __init__(self, name: str, api_key: str, model: str, base_url: str, timeout: float) -> None:
        self.name = name
        self.api_key = api_key
        self.model = model
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    async def generate(self, system_prompt: str, user_prompt: str, language: str = "en") -> GenerationResult:
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.2,
        }
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            resp = await client.post(f"{self.base_url}/chat/completions", json=payload, headers=headers)
        if resp.status_code in (401, 403):
            raise ProviderConfigError(self.name, f"Authentication failed ({resp.status_code})")
        if resp.status_code == 429 or resp.status_code >= 500:
            raise ProviderUnavailableError(self.name, f"Upstream status {resp.status_code}", retryable=True)
        if resp.status_code >= 400:
            raise ProviderUnavailableError(self.name, f"Request rejected ({resp.status_code})", retryable=False)
        data = resp.json()
        content = data["choices"][0]["message"]["content"]
        return GenerationResult(text=content, provider=self.name, model=self.model, is_mock=False)


class GeminiGenerationProvider(GenerationProvider):
    name = "gemini"

    def __init__(self, api_key: str, model: str, timeout: float) -> None:
        self.api_key = api_key
        self.model = model
        self.timeout = timeout

    async def generate(self, system_prompt: str, user_prompt: str, language: str = "en") -> GenerationResult:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent"
        payload = {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {"temperature": 0.2},
        }
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            resp = await client.post(url, params={"key": self.api_key}, json=payload)
        if resp.status_code in (401, 403):
            raise ProviderConfigError(self.name, f"Authentication failed ({resp.status_code})")
        if resp.status_code == 429 or resp.status_code >= 500:
            raise ProviderUnavailableError(self.name, f"Upstream status {resp.status_code}", retryable=True)
        if resp.status_code >= 400:
            raise ProviderUnavailableError(self.name, f"Request rejected ({resp.status_code})", retryable=False)
        data = resp.json()
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        return GenerationResult(text=text, provider=self.name, model=self.model, is_mock=False)


class GeminiEmbeddingProvider(EmbeddingProvider):
    name = "gemini"

    def __init__(self, api_key: str, model: str, dimension: int, timeout: float = 15.0) -> None:
        self.api_key = api_key
        self.model = model
        self.dimension = dimension
        self.timeout = timeout

    async def embed(self, text: str) -> List[float]:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:embedContent"
        payload = {
            "model": f"models/{self.model}",
            "content": {"parts": [{"text": text}]},
            "outputDimensionality": self.dimension,
        }
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            resp = await client.post(url, params={"key": self.api_key}, json=payload)
        if resp.status_code in (401, 403):
            raise ProviderConfigError(self.name, f"Embedding auth failed ({resp.status_code})")
        if resp.status_code >= 400:
            raise ProviderUnavailableError(self.name, f"Embedding failed ({resp.status_code})")
        return resp.json()["embedding"]["values"]


def get_embedding_provider(settings: Optional[Settings] = None) -> EmbeddingProvider:
    cfg = settings or get_settings()
    if cfg.gemini_api_key:
        return GeminiEmbeddingProvider(
            api_key=cfg.gemini_api_key,
            model=cfg.gemini_embedding_model,
            dimension=cfg.gemini_embedding_dim,
        )
    return DeterministicDemoEmbeddingProvider()


def _build_provider(name: str, cfg: Settings) -> Optional[GenerationProvider]:
    if name == "groq" and cfg.groq_api_key:
        return _OpenAICompatibleChatProvider(
            name="groq",
            api_key=cfg.groq_api_key,
            model=cfg.groq_chat_model,
            base_url="https://api.groq.com/openai/v1",
            timeout=cfg.provider_timeout_seconds,
        )
    if name == "gemini" and cfg.gemini_api_key:
        return GeminiGenerationProvider(
            api_key=cfg.gemini_api_key,
            model=cfg.gemini_chat_model,
            timeout=cfg.provider_timeout_seconds,
        )
    if name == "sarvam" and cfg.sarvam_api_key:
        return _OpenAICompatibleChatProvider(
            name="sarvam",
            api_key=cfg.sarvam_api_key,
            model=cfg.sarvam_chat_model,
            base_url="https://api.sarvam.ai/v1",
            timeout=cfg.provider_timeout_seconds,
        )
    if name == "openrouter" and cfg.openrouter_api_key:
        return _OpenAICompatibleChatProvider(
            name="openrouter",
            api_key=cfg.openrouter_api_key,
            model=cfg.openrouter_chat_model,
            base_url="https://openrouter.ai/api/v1",
            timeout=cfg.provider_timeout_seconds,
        )
    if name == "huggingface" and cfg.huggingface_api_key:
        return _OpenAICompatibleChatProvider(
            name="huggingface",
            api_key=cfg.huggingface_api_key,
            model=cfg.huggingface_chat_model,
            base_url="https://router.huggingface.co/v1",
            timeout=cfg.provider_timeout_seconds,
        )
    return None


def build_configured_route(language: str, settings: Optional[Settings] = None) -> List[GenerationProvider]:
    cfg = settings or get_settings()
    route_names = cfg.indic_route_list if language == "hi" else cfg.english_route_list
    providers: List[GenerationProvider] = []
    for name in route_names:
        provider = _build_provider(name, cfg)
        if provider is not None:
            providers.append(provider)
    return providers


def build_report_route(language: str = "en", settings: Optional[Settings] = None) -> List[GenerationProvider]:
    """Build provider route for health report recommendations, preferring Hugging Face when configured."""
    cfg = settings or get_settings()
    base_names = cfg.indic_route_list if language == "hi" else cfg.english_route_list
    ordered_names = ["huggingface", *[n for n in base_names if n != "huggingface"]]
    providers: List[GenerationProvider] = []
    for name in ordered_names:
        provider = _build_provider(name, cfg)
        if provider is not None:
            providers.append(provider)
    return providers


async def generate_with_fallback(
    system_prompt: str,
    user_prompt: str,
    language: str = "en",
    settings: Optional[Settings] = None,
    providers_override: Optional[List[GenerationProvider]] = None,
) -> GenerationResult:
    cfg = settings or get_settings()
    providers = providers_override if providers_override is not None else build_configured_route(language, cfg)

    if not providers:
        if cfg.demo_mode:
            return await DeterministicDemoGenerationProvider().generate(system_prompt, user_prompt, language)
        raise ProviderUnavailableError("none", "No live AI providers are configured.", retryable=False)

    deadline = time.monotonic() + cfg.provider_timeout_seconds
    last_err: Optional[Exception] = None

    for provider in providers:
        for attempt in range(1, cfg.provider_max_attempts + 1):
            if time.monotonic() > deadline:
                raise ProviderUnavailableError(provider.name, "Total routing deadline exceeded", retryable=True)
            try:
                return await provider.generate(system_prompt, user_prompt, language)
            except ProviderConfigError:
                # Explicit config/auth error: do not silently hop
                raise
            except (ProviderUnavailableError, httpx.TimeoutException, httpx.TransportError) as exc:
                last_err = exc
                retryable = getattr(exc, "retryable", True)
                if not retryable or attempt >= cfg.provider_max_attempts:
                    break
                await asyncio.sleep(cfg.provider_backoff_base_seconds * attempt)

    raise ProviderUnavailableError("route", f"All configured providers failed: {last_err}", retryable=True)
