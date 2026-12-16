from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

from ..database import LOCAL_PROVIDER_ID
from ..ingest import IngestOptions, IngestResult, ingest_files
from .base import ProviderCandidate, ProviderError


MEDIA_EXTENSIONS = frozenset({".mp4", ".mov", ".mkv", ".webm"})


@dataclass(frozen=True)
class LocalFolderProviderConfig:
    paths: tuple[Path, ...] = ()
    enabled: bool = True
    extensions: frozenset[str] = MEDIA_EXTENSIONS


class LocalFolderProvider:
    provider_id = LOCAL_PROVIDER_ID
    priority = 100

    def __init__(self, config: LocalFolderProviderConfig | None = None) -> None:
        self.config = config or LocalFolderProviderConfig()
        self.enabled = self.config.enabled

    def search(self, query: str, limit: int = 20) -> list[ProviderCandidate]:
        if not self.enabled:
            return []

        files = list(self.iter_media_files())
        scored = sorted(
            ((local_match_score(path, query), path) for path in files),
            key=lambda item: (-item[0], str(item[1]).lower()),
        )
        return [self.candidate_from_path(path, score) for score, path in scored[:limit]]

    def download_candidate(
        self,
        candidate: ProviderCandidate,
        data_dir: Path | None = None,
    ) -> IngestResult:
        path = self.path_from_candidate(candidate)
        result = ingest_files(
            [path],
            IngestOptions(
                data_dir=data_dir,
                provider_id=self.provider_id,
                source_url=candidate.url,
                source_metadata=candidate.raw,
            ),
        )[0]
        return result

    def iter_media_files(self):
        for root in self.config.paths:
            resolved_root = root.expanduser().resolve()

            if not resolved_root.exists():
                continue

            if resolved_root.is_file():
                if resolved_root.suffix.lower() in self.config.extensions:
                    yield resolved_root
                continue

            for path in resolved_root.rglob("*"):
                if path.is_file() and path.suffix.lower() in self.config.extensions:
                    yield path.resolve()

    def candidate_from_path(self, path: Path, score: float) -> ProviderCandidate:
        external_id = hashlib.sha256(str(path).encode("utf-8")).hexdigest()[:24]
        return ProviderCandidate(
            provider_id=self.provider_id,
            external_id=external_id,
            title=path.stem,
            url=path.as_uri(),
            raw={
                "path": str(path),
                "score": score,
                "source": self.provider_id,
            },
        )

    def path_from_candidate(self, candidate: ProviderCandidate) -> Path:
        raw_path = candidate.raw.get("path")

        if raw_path:
            path = Path(str(raw_path)).expanduser().resolve()
        else:
            parsed = urlparse(candidate.url)

            if parsed.scheme != "file":
                raise ProviderError(f"Local candidate is not a file URL: {candidate.url}")

            path = Path(parsed.path).expanduser().resolve()

        roots = [root.expanduser().resolve() for root in self.config.paths]

        if roots and not any(path == root or root in path.parents for root in roots):
            raise ProviderError(f"Local candidate is outside configured folders: {path}")

        if not path.is_file():
            raise ProviderError(f"Local candidate does not exist: {path}")

        return path


def local_match_score(path: Path, query: str) -> float:
    terms = [term for term in query.lower().replace("-", " ").split() if len(term) > 2]
    haystack = f"{path.stem} {path.parent.name}".lower().replace("-", " ")

    if not terms:
        return 0.5

    matches = sum(1 for term in terms if term in haystack)
    return round(0.35 + min(0.65, matches / max(1, len(terms))), 3)
