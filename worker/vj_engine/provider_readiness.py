from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any

from .database import PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID, YOUTUBE_PROVIDER_ID
from .providers import ProviderCandidate, ProviderError
from .providers.stock import PexelsProvider, PixabayProvider, StockProviderConfig
from .providers.youtube import YouTubeProvider, YOUTUBE_SECRET_ENV_KEYS


DEFAULT_READINESS_QUERY = "club dance floor crowd"
UPLOAD_PROVIDER_ID = "upload"
LOCAL_PROVIDER_ID = "local-folder"
NETWORK_PROVIDER_IDS = (YOUTUBE_PROVIDER_ID, PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID)
SECRET_ENVS = {
    YOUTUBE_PROVIDER_ID: YOUTUBE_SECRET_ENV_KEYS,
    PEXELS_PROVIDER_ID: ("PEXELS_API_KEY",),
    PIXABAY_PROVIDER_ID: ("PIXABAY_API_KEY", "PEXABAY_API_KEY"),
}
HARD_GATE_PATTERNS = (
    "401",
    "403",
    "429",
    "api key",
    "authorization",
    "bot",
    "cookies-from-browser",
    "forbidden",
    "not configured",
    "quota",
    "rate limit",
    "resource_exhausted",
    "sign in to confirm",
    "too many requests",
    "unauthorized",
)


@dataclass(frozen=True)
class ProviderReadinessOptions:
    live: bool = False
    query: str = DEFAULT_READINESS_QUERY
    limit: int = 3


def run_provider_readiness_smoke() -> dict[str, object]:
    return provider_readiness_report(ProviderReadinessOptions(live=False))


def provider_readiness_report(
    options: ProviderReadinessOptions | None = None,
    *,
    providers: dict[str, Any] | None = None,
) -> dict[str, object]:
    opts = options or ProviderReadinessOptions()
    provider_overrides = providers or {}
    checks = [
        static_provider_check(LOCAL_PROVIDER_ID, "local-folder-ready"),
        static_provider_check(UPLOAD_PROVIDER_ID, "upload-ready"),
        youtube_readiness(opts, provider_overrides.get(YOUTUBE_PROVIDER_ID)),
        stock_readiness(
            PEXELS_PROVIDER_ID,
            StockProviderConfig(api_key_env="PEXELS_API_KEY"),
            opts,
            provider_overrides.get(PEXELS_PROVIDER_ID),
        ),
        stock_readiness(
            PIXABAY_PROVIDER_ID,
            StockProviderConfig(
                api_key_env="PIXABAY_API_KEY",
                api_key_env_aliases=("PEXABAY_API_KEY",),
            ),
            opts,
            provider_overrides.get(PIXABAY_PROVIDER_ID),
        ),
    ]
    summary = readiness_summary(checks, opts.live)

    return {
        "ok": summary["smokeReady"],
        "liveRequested": opts.live,
        "query": opts.query if opts.live else None,
        "limit": opts.limit if opts.live else None,
        "providers": checks,
        "summary": summary,
    }


def static_provider_check(provider_id: str, reason: str) -> dict[str, object]:
    return {
        "id": provider_id,
        "configured": True,
        "status": "ready",
        "reason": reason,
        "requiresCredential": False,
        "liveCheck": "not-required",
    }


def youtube_readiness(
    options: ProviderReadinessOptions,
    provider: Any | None,
) -> dict[str, object]:
    active_provider = provider or YouTubeProvider()
    payload: dict[str, object] = {
        "id": YOUTUBE_PROVIDER_ID,
        "configured": True,
        "requiresCredential": False,
    }

    try:
        tool_payload = active_provider.tool_payload()
        payload["tool"] = secret_safe_youtube_tool(tool_payload)
    except Exception as error:  # noqa: BLE001 - readiness reports must not crash.
        return {
            **payload,
            "status": "error",
            "reason": sanitize_error(error),
            "liveCheck": "tool",
        }

    if not options.live:
        return {
            **payload,
            "status": "ready",
            "reason": "yt-dlp-tool-ready",
            "liveCheck": "tool",
        }

    return live_candidate_check(
        payload,
        active_provider,
        options,
        live_check="youtube-search",
    )


def stock_readiness(
    provider_id: str,
    config: StockProviderConfig,
    options: ProviderReadinessOptions,
    provider: Any | None,
) -> dict[str, object]:
    env_keys = (config.api_key_env, *config.api_key_env_aliases)
    configured_env = configured_env_key(env_keys)
    payload: dict[str, object] = {
        "id": provider_id,
        "configured": configured_env is not None,
        "configuredEnv": configured_env,
        "credentialEnv": config.api_key_env,
        "credentialAliases": list(config.api_key_env_aliases),
        "requiresCredential": True,
    }

    if configured_env is None:
        return {
            **payload,
            "status": "missing-credentials",
            "reason": f"{config.api_key_env} is not configured",
            "liveCheck": "skipped",
        }

    active_provider = provider or stock_provider(provider_id, config)

    if not options.live:
        return {
            **payload,
            "status": "configured",
            "reason": "credential-env-present",
            "liveCheck": "skipped",
        }

    return live_candidate_check(
        payload,
        active_provider,
        options,
        live_check=f"{provider_id}-search",
    )


def stock_provider(provider_id: str, config: StockProviderConfig) -> Any:
    if provider_id == PEXELS_PROVIDER_ID:
        return PexelsProvider(config)

    if provider_id == PIXABAY_PROVIDER_ID:
        return PixabayProvider(config)

    raise ProviderError(f"Unsupported stock provider: {provider_id}")


def live_candidate_check(
    payload: dict[str, object],
    provider: Any,
    options: ProviderReadinessOptions,
    *,
    live_check: str,
) -> dict[str, object]:
    try:
        candidates = provider.search(options.query, max(1, min(options.limit, 10)))
    except Exception as error:  # noqa: BLE001 - provider status belongs in JSON.
        return {
            **payload,
            "status": "blocked" if hard_gate_error(error) else "error",
            "reason": sanitize_error(error),
            "liveCheck": live_check,
        }

    samples = [candidate_summary(candidate) for candidate in candidates[: options.limit]]
    return {
        **payload,
        "status": "ready" if samples else "no-candidates",
        "reason": "live-candidates-found" if samples else "live-search-empty",
        "liveCheck": live_check,
        "candidateCount": len(candidates),
        "samples": samples,
    }


def readiness_summary(
    checks: list[dict[str, object]],
    live_requested: bool,
) -> dict[str, object]:
    ready_ids = [
        str(check["id"])
        for check in checks
        if check.get("status") in {"ready", "configured"}
    ]
    unavailable_ids = [
        str(check["id"])
        for check in checks
        if check.get("status")
        in {"blocked", "error", "missing-credentials", "no-candidates"}
    ]
    live_ready_ids = [
        str(check["id"])
        for check in checks
        if check.get("id") in NETWORK_PROVIDER_IDS
        and live_requested
        and check.get("liveCheck") not in {"skipped", "tool"}
        and check.get("status") == "ready"
    ]
    network_live_ready = (
        live_requested and set(live_ready_ids) == set(NETWORK_PROVIDER_IDS)
    )
    fallback_ready = all(
        check.get("status") == "ready"
        for check in checks
        if check.get("id") in {LOCAL_PROVIDER_ID, UPLOAD_PROVIDER_ID}
    )
    youtube_tool_ready = any(
        check.get("id") == YOUTUBE_PROVIDER_ID and check.get("status") == "ready"
        for check in checks
    )

    return {
        "fallbackReady": fallback_ready,
        "liveReadyProviderIds": live_ready_ids,
        "networkLiveReady": network_live_ready,
        "readyProviderIds": ready_ids,
        "smokeReady": fallback_ready and youtube_tool_ready,
        "unavailableProviderIds": unavailable_ids,
    }


def configured_env_key(keys: tuple[str, ...]) -> str | None:
    for key in keys:
        if os.environ.get(key):
            return key

    return None


def candidate_summary(candidate: ProviderCandidate) -> dict[str, object]:
    return {
        "providerId": candidate.provider_id,
        "externalId": candidate.external_id,
        "title": candidate.title,
        "url": candidate.url,
        "durationSeconds": candidate.duration_seconds,
        "channel": candidate.channel,
    }


def secret_safe_youtube_tool(payload: dict[str, Any]) -> dict[str, object]:
    yt_dlp = payload.get("yt_dlp") if isinstance(payload, dict) else None
    tool = yt_dlp if isinstance(yt_dlp, dict) else {}

    return {
        "auth": secret_safe_youtube_auth(tool.get("auth")),
        "exists": bool(tool.get("exists")),
        "nativeHomebrew": bool(tool.get("native_homebrew")),
        "version": str(tool.get("version") or ""),
        "jsRuntimeConfigured": bool(tool.get("js_runtime")),
    }


def secret_safe_youtube_auth(payload: object) -> dict[str, object]:
    auth = payload if isinstance(payload, dict) else {}

    return {
        "cookiesFileConfigured": bool(auth.get("cookiesFileConfigured")),
        "cookiesFromBrowserConfigured": bool(
            auth.get("cookiesFromBrowserConfigured")
        ),
        "extractorArgsConfigured": bool(auth.get("extractorArgsConfigured")),
        "extractorArgsCount": int(auth.get("extractorArgsCount") or 0),
        "impersonateConfigured": bool(auth.get("impersonateConfigured")),
        "sleepRequestsConfigured": bool(auth.get("sleepRequestsConfigured")),
    }


def sanitize_error(error: BaseException) -> str:
    message = str(error)[:500]

    for keys in SECRET_ENVS.values():
        for key in keys:
            value = os.environ.get(key, "")
            if value:
                message = message.replace(value, "[secret]")

    return message


def hard_gate_error(error: BaseException) -> bool:
    message = str(error).lower()

    return any(pattern in message for pattern in HARD_GATE_PATTERNS)
