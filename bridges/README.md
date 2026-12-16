# VJ Engine bridge resources

These adapters only send track and clock metadata to loopback. They do not send
audio, edit DJ libraries, or write controller mappings.

## Ableton Live

1. Open `ableton/VJTrackBridge.maxpat` in Max for Live.
2. Save it once as a Max MIDI Effect (`.amxd`). Keep
   `ableton/VJTrackBridge.js` beside the device or freeze the device in Max.
3. Drop the device on one MIDI track and enable it.
4. Select `Ableton Live` in VJ Engine.

The source patch sends the playing clip, one following clip, transport tempo,
beat phase, and play state to `127.0.0.1:9871` using the documented `/vj/*`
OSC contract. A real `.amxd` must be saved by Max for Live; this repository does
not pretend that a hand-written file is a compiled Live device.

## Other software

- `Generic OSC` listens on UDP `9874`.
- `Generic WebSocket` listens on `ws://127.0.0.1:9875/vj`.
- AlphaTheta and StageLinq bridges should translate their read-only metadata to
  the same OSC messages documented in `docs/DJ_SOURCE_SETUP.md`.
- Deck messages include normalized `fader` and `isOnAir` values so cueing never
  becomes the live track. Explicit on-air changes are immediate; inferred fader
  changes use two-snapshot hysteresis.
