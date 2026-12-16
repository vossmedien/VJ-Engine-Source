from __future__ import annotations

import json
import math
import os
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any


DEFAULT_FFMPEG = "/opt/homebrew/bin/ffmpeg"
DEFAULT_FFPROBE = "/opt/homebrew/bin/ffprobe"
MAX_PLAYBACK_FPS = 60.0


class MediaToolError(RuntimeError):
    def __init__(self, message: str, stderr: str = "") -> None:
        super().__init__(message)
        self.stderr = stderr


@dataclass(frozen=True)
class MediaTools:
    ffmpeg: Path
    ffprobe: Path


@dataclass(frozen=True)
class VideoMetadata:
    duration_seconds: float
    width: int
    height: int
    fps: float
    video_codec: str
    audio_codec: str | None
    container: str | None
    raw: dict[str, Any]


@dataclass(frozen=True)
class VideoStats:
    brightness: float
    motion: float


def resolve_media_tools() -> MediaTools:
    ffmpeg = Path(os.environ.get("VJ_ENGINE_FFMPEG", DEFAULT_FFMPEG)).expanduser()
    ffprobe = Path(os.environ.get("VJ_ENGINE_FFPROBE", DEFAULT_FFPROBE)).expanduser()

    if not ffmpeg.is_file() or not os.access(ffmpeg, os.X_OK):
        raise MediaToolError(
            f"ffmpeg executable is not available: {ffmpeg}. "
            "Install native Apple-Silicon ffmpeg with /opt/homebrew/bin/brew install ffmpeg."
        )

    if not ffprobe.is_file() or not os.access(ffprobe, os.X_OK):
        raise MediaToolError(
            f"ffprobe executable is not available: {ffprobe}. "
            "Install native Apple-Silicon ffmpeg with /opt/homebrew/bin/brew install ffmpeg."
        )

    return MediaTools(ffmpeg=ffmpeg.resolve(), ffprobe=ffprobe.resolve())


def media_tools_payload() -> dict[str, object]:
    tools = resolve_media_tools()

    return {
        "ffmpeg": _tool_payload(tools.ffmpeg),
        "ffprobe": _tool_payload(tools.ffprobe),
    }


def probe_video(path: Path, tools: MediaTools | None = None) -> VideoMetadata:
    selected_tools = tools or resolve_media_tools()
    payload = run_json(
        [
            str(selected_tools.ffprobe),
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(path),
        ],
        timeout_seconds=30,
    )

    video_stream = next(
        (stream for stream in payload.get("streams", []) if stream.get("codec_type") == "video"),
        None,
    )

    if not video_stream:
        raise MediaToolError(f"No video stream found in {path}")

    audio_stream = next(
        (stream for stream in payload.get("streams", []) if stream.get("codec_type") == "audio"),
        None,
    )
    format_payload = payload.get("format", {})
    duration = _float_or_zero(video_stream.get("duration")) or _float_or_zero(
        format_payload.get("duration")
    )

    return VideoMetadata(
        duration_seconds=round(duration, 3),
        width=int(video_stream.get("width") or 0),
        height=int(video_stream.get("height") or 0),
        fps=parse_fraction(str(video_stream.get("avg_frame_rate") or "0/1")),
        video_codec=str(video_stream.get("codec_name") or "unknown"),
        audio_codec=str(audio_stream.get("codec_name")) if audio_stream else None,
        container=str(format_payload.get("format_name")) if format_payload else None,
        raw=payload,
    )


def transcode_proxy(
    source_path: Path,
    output_path: Path,
    metadata: VideoMetadata,
    tools: MediaTools | None = None,
) -> None:
    selected_tools = tools or resolve_media_tools()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    if not math.isfinite(metadata.fps) or metadata.fps <= 0:
        raise MediaToolError(
            f"Cannot create CFR proxy without a positive source frame rate: {metadata.fps}"
        )

    video_filters = ["format=yuv420p"]
    target_fps = min(metadata.fps, MAX_PLAYBACK_FPS)

    if metadata.width > 1920 or metadata.height > 1080:
        video_filters.insert(
            0,
            "scale=1920:1080:force_original_aspect_ratio=increase,"
            "crop=1920:1080",
        )

    video_filters.append(f"fps={target_fps:g}")

    run_command(
        [
            str(selected_tools.ffmpeg),
            "-hide_banner",
            "-y",
            "-i",
            str(source_path),
            "-map",
            "0:v:0",
            "-an",
            "-vf",
            ",".join(video_filters),
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "23",
            "-fps_mode",
            "cfr",
            "-movflags",
            "+faststart",
            str(output_path),
        ],
        timeout_seconds=120,
    )


def extract_frame(
    source_path: Path,
    output_path: Path,
    size_width: int,
    at_seconds: float,
    tools: MediaTools | None = None,
) -> None:
    selected_tools = tools or resolve_media_tools()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    run_command(
        [
            str(selected_tools.ffmpeg),
            "-hide_banner",
            "-y",
            "-ss",
            f"{max(0, at_seconds):.3f}",
            "-i",
            str(source_path),
            "-frames:v",
            "1",
            "-vf",
            f"scale={size_width}:-2",
            "-update",
            "1",
            str(output_path),
        ],
        timeout_seconds=45,
    )


def detect_scene_cuts(
    source_path: Path,
    duration_seconds: float,
    tools: MediaTools | None = None,
) -> list[float]:
    if duration_seconds <= 1:
        return []

    selected_tools = tools or resolve_media_tools()
    analysis_duration = min(duration_seconds, 90)
    keyframe_only = analysis_duration >= 10
    decode_args = ["-skip_frame", "nokey"] if keyframe_only else []
    scene_filter = (
        "scale=320:-2:flags=fast_bilinear,select=gt(scene\\,0.35),showinfo"
        if keyframe_only
        else (
            "fps=4,scale=320:-2:flags=fast_bilinear,"
            "select=gt(scene\\,0.35),showinfo"
        )
    )
    completed = run_command(
        [
            str(selected_tools.ffmpeg),
            "-hide_banner",
            *decode_args,
            "-i",
            str(source_path),
            "-t",
            f"{analysis_duration:.3f}",
            "-filter:v",
            scene_filter,
            "-an",
            "-f",
            "null",
            "-",
        ],
        timeout_seconds=90,
        check=False,
    )

    if completed.returncode != 0:
        return []

    scene_times: list[float] = []

    for line in completed.stderr.splitlines():
        marker = "pts_time:"
        if marker not in line:
            continue

        raw_value = line.split(marker, 1)[1].split(" ", 1)[0]

        try:
            value = float(raw_value)
        except ValueError:
            continue

        if 0.25 < value < duration_seconds - 0.25:
            scene_times.append(round(value, 3))

    return sorted(set(scene_times))


def sample_video_stats(
    source_path: Path,
    duration_seconds: float,
    tools: MediaTools | None = None,
) -> VideoStats:
    selected_tools = tools or resolve_media_tools()
    frame_size = 32 * 32 * 3
    frame_count = max(3, min(20, round(duration_seconds * 2) if duration_seconds else 6))
    completed = run_command(
        [
            str(selected_tools.ffmpeg),
            "-hide_banner",
            "-v",
            "error",
            "-i",
            str(source_path),
            "-vf",
            "fps=2,scale=32:32:flags=fast_bilinear",
            "-frames:v",
            str(frame_count),
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "pipe:1",
        ],
        timeout_seconds=60,
        capture_bytes=True,
        check=False,
    )

    if completed.returncode != 0 or not completed.stdout:
        return VideoStats(brightness=0, motion=0)

    raw_bytes = bytes(completed.stdout)
    frames = [
        raw_bytes[index : index + frame_size]
        for index in range(0, len(raw_bytes), frame_size)
        if len(raw_bytes[index : index + frame_size]) == frame_size
    ]

    if not frames:
        return VideoStats(brightness=0, motion=0)

    brightness_values = [_brightness(frame) for frame in frames]
    motion_values = [
        _frame_diff(previous, current)
        for previous, current in zip(frames, frames[1:], strict=False)
    ]

    return VideoStats(
        brightness=round(sum(brightness_values) / len(brightness_values), 3),
        motion=round(sum(motion_values) / len(motion_values), 3) if motion_values else 0,
    )


def sample_effective_fps(
    source_path: Path,
    duration_seconds: float,
    nominal_fps: float,
    tools: MediaTools | None = None,
) -> float:
    """Estimate visible frame cadence after duplicate-frame removal."""
    if duration_seconds <= 0 or nominal_fps <= 0:
        return max(0.0, nominal_fps)

    selected_tools = tools or resolve_media_tools()
    sample_duration = min(3.0, duration_seconds)
    start_seconds = min(
        max(0.0, duration_seconds * 0.25),
        max(0.0, duration_seconds - sample_duration),
    )
    completed = run_command(
        [
            str(selected_tools.ffmpeg),
            "-hide_banner",
            "-v",
            "error",
            "-ss",
            f"{start_seconds:.3f}",
            "-i",
            str(source_path),
            "-t",
            f"{sample_duration:.3f}",
            "-vf",
            "scale=320:-2:flags=fast_bilinear,mpdecimate",
            "-an",
            "-progress",
            "pipe:1",
            "-nostats",
            "-f",
            "null",
            "-",
        ],
        timeout_seconds=45,
        check=False,
    )

    if completed.returncode != 0 or not isinstance(completed.stdout, str):
        return nominal_fps

    frame_counts = []
    for line in completed.stdout.splitlines():
        if not line.startswith("frame="):
            continue
        try:
            frame_counts.append(int(line.split("=", 1)[1].strip()))
        except ValueError:
            continue

    if not frame_counts:
        return nominal_fps

    measured = max(frame_counts) / sample_duration
    return round(min(nominal_fps, measured), 3)


def sample_video_frames(
    source_path: Path,
    duration_seconds: float,
    *,
    width: int,
    height: int,
    max_frames: int,
    tools: MediaTools | None = None,
) -> list[bytes]:
    selected_tools = tools or resolve_media_tools()
    frame_size = width * height * 3
    frame_count = max(2, min(max_frames, round(duration_seconds * 2) or 2))
    completed = run_command(
        [
            str(selected_tools.ffmpeg),
            "-hide_banner",
            "-v",
            "error",
            "-i",
            str(source_path),
            "-vf",
            f"fps=2,scale={width}:{height}:flags=fast_bilinear",
            "-frames:v",
            str(frame_count),
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "pipe:1",
        ],
        timeout_seconds=60,
        capture_bytes=True,
        check=False,
    )

    if completed.returncode != 0 or not completed.stdout:
        return []

    raw_bytes = bytes(completed.stdout)
    return [
        raw_bytes[index : index + frame_size]
        for index in range(0, len(raw_bytes), frame_size)
        if len(raw_bytes[index : index + frame_size]) == frame_size
    ]


def sample_video_fingerprint(
    source_path: Path,
    duration_seconds: float,
    tools: MediaTools | None = None,
) -> str | None:
    selected_tools = tools or resolve_media_tools()
    at_seconds = min(max(duration_seconds * 0.33, 0), 3)
    completed = run_command(
        [
            str(selected_tools.ffmpeg),
            "-hide_banner",
            "-v",
            "error",
            "-ss",
            f"{at_seconds:.3f}",
            "-i",
            str(source_path),
            "-frames:v",
            "1",
            "-vf",
            "scale=8:8:flags=fast_bilinear,format=gray",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "gray",
            "pipe:1",
        ],
        timeout_seconds=30,
        capture_bytes=True,
        check=False,
    )

    if completed.returncode != 0 or not completed.stdout:
        return None

    frame = bytes(completed.stdout)

    if len(frame) < 64:
        return None

    pixels = frame[:64]
    average = sum(pixels) / len(pixels)
    bit_string = "".join("1" if value >= average else "0" for value in pixels)
    return f"ahash:{int(average):02x}:{int(bit_string, 2):016x}"


def run_json(command: list[str], timeout_seconds: int) -> dict[str, Any]:
    completed = run_command(command, timeout_seconds=timeout_seconds)

    try:
        return json.loads(completed.stdout)
    except json.JSONDecodeError as error:
        raise MediaToolError(f"Tool did not return valid JSON: {command[0]}") from error


def run_command(
    command: list[str],
    timeout_seconds: int,
    *,
    check: bool = True,
    capture_bytes: bool = False,
) -> subprocess.CompletedProcess[str] | subprocess.CompletedProcess[bytes]:
    try:
        completed = subprocess.run(
            command,
            check=False,
            capture_output=True,
            text=not capture_bytes,
            timeout=timeout_seconds,
        )
    except subprocess.TimeoutExpired as error:
        raise MediaToolError(
            f"Media tool timed out after {timeout_seconds}s: {command[0]}"
        ) from error

    if check and completed.returncode != 0:
        stderr = (
            completed.stderr.decode("utf-8", "replace")
            if isinstance(completed.stderr, bytes)
            else completed.stderr
        )
        raise MediaToolError(
            f"Media tool failed with exit code {completed.returncode}: {command[0]}",
            stderr=stderr,
        )

    return completed


def parse_fraction(value: str) -> float:
    if "/" not in value:
        return _float_or_zero(value)

    numerator, denominator = value.split("/", 1)
    denominator_value = _float_or_zero(denominator)

    if denominator_value == 0:
        return 0

    return round(_float_or_zero(numerator) / denominator_value, 3)


def _tool_payload(path: Path) -> dict[str, object]:
    return {
        "path": str(path),
        "exists": path.is_file(),
        "native_homebrew": str(path).startswith("/opt/homebrew/"),
    }


def _float_or_zero(value: object) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0


def _brightness(frame: bytes) -> float:
    total = 0.0

    for index in range(0, len(frame), 3):
        red = frame[index]
        green = frame[index + 1]
        blue = frame[index + 2]
        total += 0.2126 * red + 0.7152 * green + 0.0722 * blue

    return total / (len(frame) / 3) / 255


def _frame_diff(previous: bytes, current: bytes) -> float:
    total = sum(abs(left - right) for left, right in zip(previous, current, strict=True))
    return total / len(previous) / 255
