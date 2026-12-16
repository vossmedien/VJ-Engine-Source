import { describe, expect, it } from "vitest";
import {
  parseDelimitedPlan,
  parseM3uPlan,
  parsePlsPlan,
  parseRekordboxXml,
  parseTraktorNml,
} from "./djTrackPlanParsers";

describe("DJ track plan parsers", () => {
  it("uses the Traktor preparation playlist order instead of collection order", () => {
    const tracks = parseTraktorNml(`
      <NML>
        <COLLECTION>
          <ENTRY TITLE="First" ARTIST="DJ A"><PRIMARYKEY KEY="one"/><INFO GENRE="Techno" PLAYTIME="300"/><TEMPO BPM="130"/></ENTRY>
          <ENTRY TITLE="Second" ARTIST="DJ B"><PRIMARYKEY KEY="two"/><TEMPO BPM="132"/></ENTRY>
        </COLLECTION>
        <PLAYLISTS><NODE><SUBNODES><NODE NAME="Preparation"><PLAYLIST>
          <ENTRY><PRIMARYKEY KEY="two"/></ENTRY><ENTRY><PRIMARYKEY KEY="one"/></ENTRY>
        </PLAYLIST></NODE></SUBNODES></NODE></PLAYLISTS>
      </NML>
    `);

    expect(tracks.map((track) => track.title)).toEqual(["Second", "First"]);
    expect(tracks[1]).toMatchObject({
      bpm: 130,
      durationMs: 300_000,
      genre: "Techno",
    });
  });

  it("preserves Traktor identity, key and local file metadata", () => {
    const [track] = parseTraktorNml(`
      <NML>
        <COLLECTION>
          <ENTRY TITLE="Pulse (Warehouse Remix)" ARTIST="DJ A">
            <PRIMARYKEY KEY="track-42"/>
            <LOCATION DIR="/:Music/:Set/:" FILE="Pulse.aiff"/>
            <INFO ISRC="DE-ABC-26-12345" PLAYTIME="301"/>
            <MUSICAL_KEY VALUE="8A"/>
          </ENTRY>
        </COLLECTION>
      </NML>
    `);

    expect(track).toMatchObject({
      canonicalKey: "isrc:DEABC2612345",
      durationMs: 301_000,
      isrc: "DEABC2612345",
      musicalKey: "8A",
      providerTrackId: "track-42",
      remix: "Warehouse Remix",
      title: "Pulse",
      uri: "/Music/Set/Pulse.aiff",
    });
  });

  it("resolves rekordbox playlist references against the collection", () => {
    const tracks = parseRekordboxXml(`
      <DJ_PLAYLISTS>
        <COLLECTION>
          <TRACK TrackID="1" Name="Alpha" Artist="One" AverageBpm="126"/>
          <TRACK TrackID="2" Name="Beta" Artist="Two" AverageBpm="128"/>
        </COLLECTION>
        <PLAYLISTS><NODE Name="Preparation"><TRACK Key="2"/><TRACK Key="1"/></NODE></PLAYLISTS>
      </DJ_PLAYLISTS>
    `);
    expect(tracks.map((track) => track.title)).toEqual(["Beta", "Alpha"]);
  });

  it("preserves rekordbox provider and remix metadata", () => {
    const [track] = parseRekordboxXml(`
      <DJ_PLAYLISTS>
        <COLLECTION>
          <TRACK TrackID="77" Name="Signal" Artist="DJ B"
            Location="file://localhost/Music/Signal.wav" Tonality="4A"
            Remixer="Club Rework" ISRC="GB-ZZZ-26-76543" TotalTime="245"/>
        </COLLECTION>
      </DJ_PLAYLISTS>
    `);

    expect(track).toMatchObject({
      canonicalKey: "isrc:GBZZZ2676543",
      isrc: "GBZZZ2676543",
      musicalKey: "4A",
      providerTrackId: "77",
      remix: "Club Rework",
      uri: "file://localhost/Music/Signal.wav",
    });
  });

  it("parses M3U and delimited exports without duplicate audio work", () => {
    expect(
      parseM3uPlan(
        "#EXTM3U\n#EXTINF:240,DJ One - Tunnel\n/Music/Tunnel.mp3",
        "serato",
      )[0],
    ).toMatchObject({
      artists: ["DJ One"],
      durationMs: 240_000,
      title: "Tunnel",
    });
    expect(
      parseDelimitedPlan("Title;Artist;BPM\nRelease;DJ Two;134", "serato")[0],
    ).toMatchObject({ artists: ["DJ Two"], bpm: 134, title: "Release" });
  });

  it("parses quoted CSV fields without splitting embedded commas", () => {
    const tracks = parseDelimitedPlan(
      ["Title,Artist,BPM", '"Warehouse, Extended Mix","DJ Example",132'].join(
        "\n",
      ),
      "serato",
    );

    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      artists: ["DJ Example"],
      bpm: 132,
      title: "Warehouse, Extended Mix",
    });
  });

  it("maps rich delimited metadata to the shared identity contract", () => {
    const [track] = parseDelimitedPlan(
      [
        "ID;Title;Artist;Album;Duration;Genre;ISRC;Key;Remix;Path",
        "abc-7;Release;DJ Two;Night Shift;04:01;Techno;US-AAA-26-12345;9A;Dub Mix;/Music/Release.wav",
      ].join("\n"),
      "serato",
    );

    expect(track).toMatchObject({
      album: "Night Shift",
      canonicalKey: "isrc:USAAA2612345",
      durationMs: 241_000,
      genre: "Techno",
      isrc: "USAAA2612345",
      localFileFingerprint: expect.stringMatching(/^[a-f0-9]{32}$/u),
      musicalKey: "9A",
      providerTrackId: "abc-7",
      remix: "Dub Mix",
    });
  });

  it("parses PLS playlists in their declared order", () => {
    const tracks = parsePlsPlan(
      [
        "[playlist]",
        "File2=/Music/DJ Two - Second.mp3",
        "Title2=DJ Two - Second",
        "Length2=240",
        "File1=/Music/DJ One - First.mp3",
        "Title1=DJ One - First",
        "Length1=180",
      ].join("\n"),
      "file-import",
    );

    expect(tracks.map((track) => track.title)).toEqual(["First", "Second"]);
    expect(tracks[0]).toMatchObject({
      artists: ["DJ One"],
      durationMs: 180_000,
    });
  });
});
