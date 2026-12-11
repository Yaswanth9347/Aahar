from abc import ABC, abstractmethod
from dataclasses import dataclass
import hashlib
import math
from typing import List, Optional


class ProviderUnavailableError(Exception):
    def __init__(self, provider: str, reason: str, retryable: bool = True) -> None:
        self.provider = provider
        self.reason = reason
        self.retryable = retryable
        super().__init__(f"{provider}: {reason}")


class ProviderConfigError(Exception):
    def __init__(self, provider: str, reason: str) -> None:
        self.provider = provider
        self.reason = reason
        super().__init__(f"{provider}: {reason}")


@dataclass(frozen=True)
class GenerationResult:
    text: str
    provider: str
    model: str
    is_mock: bool = False


class GenerationProvider(ABC):
    name: str

    @abstractmethod
    async def generate(self, system_prompt: str, user_prompt: str, language: str = "en") -> GenerationResult:
        raise NotImplementedError


class EmbeddingProvider(ABC):
    name: str
    model: str
    dimension: int

    @abstractmethod
    async def embed(self, text: str) -> List[float]:
        raise NotImplementedError


class DeterministicDemoEmbeddingProvider(EmbeddingProvider):
    """Deterministic hash-based embedding for offline/test/demo when no live embedding key is configured.
    Maintains a fixed 768-dim unit-normalized vector space. Never mixed with live Gemini embeddings.
    """

    name = "demo_hash"
    model = "demo-hash-768-v1"
    dimension = 768

    async def embed(self, text: str) -> List[float]:
        vec = [0.0] * self.dimension
        tokens = [t.strip(".,!?;:\"'()[]").lower() for t in text.split() if t.strip()]
        if not tokens:
            return vec
        for tok in tokens:
            digest = hashlib.sha256(tok.encode("utf-8")).digest()
            idx = int.from_bytes(digest[:4], "big") % self.dimension
            sign = 1.0 if (digest[4] % 2 == 0) else -1.0
            vec[idx] += sign
        norm = math.sqrt(sum(v * v for v in vec)) or 1.0
        return [v / norm for v in vec]


class DeterministicDemoGenerationProvider(GenerationProvider):
    """Explicit demo/test generator used only when DEMO_MODE=true and no live keys are configured."""

    name = "demo_grounded_synthesizer"

    async def generate(self, system_prompt: str, user_prompt: str, language: str = "en") -> GenerationResult:
        # Extracts evidence lines from the prompt without inventing facts
        lines = [ln.strip() for ln in user_prompt.splitlines() if ln.strip().startswith("[Evidence")]
        if not lines:
            text = "No eligible evidence was available to answer this question."
        elif language == "hi":
            text = "उपलब्ध प्रमाणों के आधार पर (केवल शैक्षिक जानकारी): " + " | ".join(lines[:3])
        else:
            text = "Based on the retrieved educational records: " + " | ".join(lines[:3])
        return GenerationResult(text=text, provider=self.name, model="demo-template-v1", is_mock=True)
