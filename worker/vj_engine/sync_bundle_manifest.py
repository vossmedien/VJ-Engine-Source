from __future__ import annotations

import json
import zipfile
from typing import Any

BUNDLE_SCHEMA_VERSION = 2
SUPPORTED_BUNDLE_SCHEMA_VERSIONS = frozenset((1, 2))
MANIFEST_NAME = "manifest.json"


class SyncIntegrityError(RuntimeError):
    pass


def load_manifest(bundle: zipfile.ZipFile) -> dict[str, Any]:
    try:
        return json.loads(bundle.read(MANIFEST_NAME).decode("utf-8"))
    except KeyError as error:
        raise SyncIntegrityError("Bundle manifest is missing.") from error
    except json.JSONDecodeError as error:
        raise SyncIntegrityError("Bundle manifest is invalid JSON.") from error


def validate_manifest(manifest: dict[str, Any]) -> None:
    if manifest.get("schema_version") not in SUPPORTED_BUNDLE_SCHEMA_VERSIONS:
        raise SyncIntegrityError("Bundle schema version is unsupported.")

    if not isinstance(manifest.get("assets"), list):
        raise SyncIntegrityError("Bundle manifest assets are invalid.")

    if manifest.get("schema_version") == 2:
        for asset in manifest["assets"]:
            if not isinstance(asset, dict) or not isinstance(
                asset.get("track_links"), list
            ):
                raise SyncIntegrityError("Bundle manifest track links are invalid.")
