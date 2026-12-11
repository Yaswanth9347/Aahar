from functools import lru_cache
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file="../.env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Application Mode
    app_env: str = "development"
    demo_mode: bool = True
    log_level: str = "INFO"

    # API & CORS
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    api_prefix: str = "/api/v1"
    cors_allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Database & Supabase
    database_url: str = "postgresql+asyncpg://postgres:postgres@127.0.0.1:54322/postgres"
    supabase_url: str = "http://127.0.0.1:54321"
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""
    supabase_jwt_audience: str = "authenticated"
    supabase_storage_bucket_reports: str = "private-reports"
    supabase_storage_bucket_media: str = "community-media"
    tribal_invite_code: str = "AHARA-TRIBAL-2026"
    admin_invite_code: str = "AHARA-ADMIN-2026"

    # AI Providers (enabled only when key is non-empty)
    gemini_api_key: str = ""
    gemini_chat_model: str = "gemini-3.5-flash-lite"
    gemini_embedding_model: str = "gemini-embedding-001"
    gemini_embedding_dim: int = 768

    groq_api_key: str = ""
    groq_chat_model: str = "llama-3.3-70b-versatile"
    groq_whisper_model: str = "whisper-large-v3-turbo"

    sarvam_api_key: str = ""
    sarvam_chat_model: str = "sarvam-m"

    openrouter_api_key: str = ""
    openrouter_chat_model: str = "meta-llama/llama-3.3-70b-instruct:free"

    huggingface_api_key: str = ""
    huggingface_chat_model: str = "meta-llama/Llama-3.3-70B-Instruct"
    huggingface_recipe_dataset: str = "AkashPS11/recipes_data_food.com"
    huggingface_recipe_config: str = "default"
    huggingface_recipe_split: str = "train"

    # Provider Routing & Limits
    provider_english_route: str = "groq,gemini,openrouter"
    provider_indic_route: str = "sarvam,gemini,groq"
    provider_timeout_seconds: float = 20.0
    provider_max_attempts: int = 2
    provider_backoff_base_seconds: float = 0.5

    # Jobs, Uploads & Retention
    job_poll_interval_seconds: int = 2
    job_lease_seconds: int = 60
    job_max_attempts: int = 3
    max_upload_bytes: int = 10 * 1024 * 1024
    max_pdf_pages: int = 10
    max_image_dimension: int = 4096
    temp_report_retention_hours: int = 24
    max_voice_upload_bytes: int = 5 * 1024 * 1024

    @property
    def cors_origins_list(self) -> List[str]:
        return [o.strip() for o in self.cors_allowed_origins.split(",") if o.strip()]

    @property
    def english_route_list(self) -> List[str]:
        return [p.strip() for p in self.provider_english_route.split(",") if p.strip()]

    @property
    def indic_route_list(self) -> List[str]:
        return [p.strip() for p in self.provider_indic_route.split(",") if p.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
