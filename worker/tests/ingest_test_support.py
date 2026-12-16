from __future__ import annotations

import sqlite3

from vj_engine.media_tools import VideoMetadata


def scalar(connection: sqlite3.Connection, query: str) -> int:
    return int(connection.execute(query).fetchone()[0])


def playback_metadata(
    *,
    fps: float,
    codec: str = "h264",
    container: str = "mov,mp4,m4a,3gp,3g2,mj2",
) -> VideoMetadata:
    return VideoMetadata(
        duration_seconds=10,
        width=1920,
        height=1080,
        fps=fps,
        video_codec=codec,
        audio_codec=None,
        container=container,
        raw={
            "streams": [
                {
                    "codec_type": "video",
                    "codec_name": codec,
                    "pix_fmt": "yuv420p",
                }
            ]
        },
    )
