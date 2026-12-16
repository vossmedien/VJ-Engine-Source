{
  "patcher": {
    "fileversion": 1,
    "appversion": {
      "major": 8,
      "minor": 6,
      "revision": 0,
      "architecture": "arm64",
      "modernui": 1
    },
    "classnamespace": "box",
    "rect": [80.0, 80.0, 760.0, 430.0],
    "openinpresentation": 1,
    "devicewidth": 440.0,
    "boxes": [
      {
        "box": {
          "id": "toggle",
          "maxclass": "live.toggle",
          "patching_rect": [35.0, 40.0, 24.0, 24.0],
          "presentation": 1,
          "presentation_rect": [12.0, 12.0, 24.0, 24.0]
        }
      },
      {
        "box": {
          "id": "label",
          "maxclass": "comment",
          "text": "VJ Track Bridge   OSC 127.0.0.1:9871",
          "patching_rect": [70.0, 42.0, 300.0, 22.0],
          "presentation": 1,
          "presentation_rect": [45.0, 13.0, 300.0, 22.0]
        }
      },
      {
        "box": {
          "id": "loadbang",
          "maxclass": "newobj",
          "text": "loadbang",
          "patching_rect": [35.0, 85.0, 60.0, 22.0]
        }
      },
      {
        "box": {
          "id": "one",
          "maxclass": "message",
          "text": "1",
          "patching_rect": [105.0, 85.0, 32.0, 22.0]
        }
      },
      {
        "box": {
          "id": "select",
          "maxclass": "newobj",
          "text": "sel 1 0",
          "patching_rect": [35.0, 125.0, 55.0, 22.0]
        }
      },
      {
        "box": {
          "id": "start",
          "maxclass": "message",
          "text": "start",
          "patching_rect": [105.0, 125.0, 45.0, 22.0]
        }
      },
      {
        "box": {
          "id": "stop",
          "maxclass": "message",
          "text": "stop",
          "patching_rect": [160.0, 125.0, 42.0, 22.0]
        }
      },
      {
        "box": {
          "id": "js",
          "maxclass": "newobj",
          "text": "js VJTrackBridge.js",
          "patching_rect": [35.0, 175.0, 145.0, 22.0]
        }
      },
      {
        "box": {
          "id": "current",
          "maxclass": "newobj",
          "text": "oscformat vj current",
          "patching_rect": [35.0, 225.0, 135.0, 22.0]
        }
      },
      {
        "box": {
          "id": "plan",
          "maxclass": "newobj",
          "text": "oscformat vj plan",
          "patching_rect": [180.0, 225.0, 120.0, 22.0]
        }
      },
      {
        "box": {
          "id": "clock",
          "maxclass": "newobj",
          "text": "oscformat vj clock",
          "patching_rect": [310.0, 225.0, 125.0, 22.0]
        }
      },
      {
        "box": {
          "id": "planreset",
          "maxclass": "newobj",
          "text": "oscformat vj plan reset",
          "patching_rect": [445.0, 225.0, 155.0, 22.0]
        }
      },
      {
        "box": {
          "id": "clear",
          "maxclass": "newobj",
          "text": "oscformat vj clear",
          "patching_rect": [610.0, 225.0, 115.0, 22.0]
        }
      },
      {
        "box": {
          "id": "udp",
          "maxclass": "newobj",
          "text": "udpsend 127.0.0.1 9871",
          "patching_rect": [275.0, 285.0, 165.0, 22.0]
        }
      },
      {
        "box": {
          "id": "midiin",
          "maxclass": "newobj",
          "text": "midiin",
          "patching_rect": [35.0, 335.0, 48.0, 22.0]
        }
      },
      {
        "box": {
          "id": "midiout",
          "maxclass": "newobj",
          "text": "midiout",
          "patching_rect": [105.0, 335.0, 55.0, 22.0]
        }
      }
    ],
    "lines": [
      { "patchline": { "source": ["loadbang", 0], "destination": ["one", 0] } },
      { "patchline": { "source": ["one", 0], "destination": ["toggle", 0] } },
      {
        "patchline": { "source": ["toggle", 0], "destination": ["select", 0] }
      },
      { "patchline": { "source": ["select", 0], "destination": ["start", 0] } },
      { "patchline": { "source": ["select", 1], "destination": ["stop", 0] } },
      { "patchline": { "source": ["start", 0], "destination": ["js", 0] } },
      { "patchline": { "source": ["stop", 0], "destination": ["js", 0] } },
      { "patchline": { "source": ["js", 0], "destination": ["current", 0] } },
      { "patchline": { "source": ["js", 1], "destination": ["plan", 0] } },
      { "patchline": { "source": ["js", 2], "destination": ["clock", 0] } },
      { "patchline": { "source": ["js", 3], "destination": ["planreset", 0] } },
      { "patchline": { "source": ["js", 4], "destination": ["clear", 0] } },
      { "patchline": { "source": ["current", 0], "destination": ["udp", 0] } },
      { "patchline": { "source": ["plan", 0], "destination": ["udp", 0] } },
      { "patchline": { "source": ["clock", 0], "destination": ["udp", 0] } },
      {
        "patchline": { "source": ["planreset", 0], "destination": ["udp", 0] }
      },
      { "patchline": { "source": ["clear", 0], "destination": ["udp", 0] } },
      {
        "patchline": { "source": ["midiin", 0], "destination": ["midiout", 0] }
      }
    ]
  }
}
