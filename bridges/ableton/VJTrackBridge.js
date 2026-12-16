/* eslint-disable @typescript-eslint/no-unused-vars */
/* global LiveAPI, Task, outlet, post */
/* global autowatch:writable, inlets:writable, outlets:writable */

autowatch = 1;
inlets = 1;
outlets = 5;

var pollTask = null;
var intervalMs = 250;

function start() {
  stop();
  pollTask = new Task(poll, this);
  pollTask.interval = intervalMs;
  pollTask.repeat();
  poll();
}

function stop() {
  if (pollTask) {
    pollTask.cancel();
    pollTask = null;
  }
  outlet(4, "bang");
}

function notifydeleted() {
  stop();
}

function poll() {
  try {
    var song = new LiveAPI("live_set");
    var bpm = numberProperty(song, "tempo", 120);
    var songTime = numberProperty(song, "current_song_time", 0);
    var playing = numberProperty(song, "is_playing", 0) > 0 ? 1 : 0;
    var phase = songTime - Math.floor(songTime);
    outlet(2, [bpm, phase, playing]);
    outlet(3, "bang");

    var active = activeClip(song, bpm);
    if (!active) {
      outlet(4, "bang");
      return;
    }

    outlet(0, [
      active.title,
      active.artist,
      bpm,
      active.durationMs,
      active.progressMs,
      playing,
    ]);

    var next = nextClip(active.trackIndex, active.slotIndex, bpm);
    if (next) {
      outlet(1, [next.title, next.artist, bpm, next.durationMs]);
    }
  } catch (error) {
    post("VJ Track Bridge: " + error + "\n");
  }
}

function activeClip(song, bpm) {
  var trackCount = Math.min(128, safeCount(song, "tracks"));
  for (var trackIndex = 0; trackIndex < trackCount; trackIndex += 1) {
    var track = new LiveAPI("live_set tracks " + trackIndex);
    var slotIndex = Math.floor(numberProperty(track, "playing_slot_index", -1));
    if (slotIndex < 0) continue;
    var clip = clipAt(trackIndex, slotIndex, bpm);
    if (!clip) continue;
    clip.trackIndex = trackIndex;
    clip.slotIndex = slotIndex;
    return clip;
  }
  return null;
}

function nextClip(trackIndex, slotIndex, bpm) {
  for (var offset = 1; offset <= 8; offset += 1) {
    var clip = clipAt(trackIndex, slotIndex + offset, bpm);
    if (clip) return clip;
  }
  return null;
}

function clipAt(trackIndex, slotIndex, bpm) {
  var slot = new LiveAPI(
    "live_set tracks " + trackIndex + " clip_slots " + slotIndex + " clip",
  );
  if (!slot || !slot.id) return null;
  var track = new LiveAPI("live_set tracks " + trackIndex);
  var lengthBeats = numberProperty(slot, "length", 0);
  var positionBeats = numberProperty(slot, "playing_position", 0);
  var beatMs = 60_000 / Math.max(30, bpm || 120);
  return {
    artist: textProperty(track, "name", "Ableton Live"),
    durationMs: Math.max(0, Math.round(lengthBeats * beatMs)),
    progressMs: Math.max(0, Math.round(positionBeats * beatMs)),
    title: textProperty(slot, "name", "Clip " + (slotIndex + 1)),
  };
}

function safeCount(api, property) {
  try {
    return Number(api.getcount(property)) || 0;
  } catch (error) {
    return 0;
  }
}

function numberProperty(api, property, fallback) {
  var value = firstValue(api.get(property));
  var parsed = Number(value);
  return isFinite(parsed) ? parsed : fallback;
}

function textProperty(api, property, fallback) {
  var value = firstValue(api.get(property));
  return value === undefined || value === null || String(value) === ""
    ? fallback
    : String(value);
}

function firstValue(value) {
  if (value instanceof Array) {
    return value.length > 1 && value[0] === "id" ? value[1] : value[0];
  }
  return value;
}
