# VJ Engine 0.2.0

[Deutsch](#deutsch) · [English](#english) · [DMG & SHA-256](https://github.com/vossmedien/VJ-Engine-Source/releases/latest)

## Deutsch

Bereite eigene Clips vor, prüfe sie in der Vorschau und spiele sie am zweiten Bildschirm aus. Die Wiedergabe vorbereiteter Inhalte läuft lokal. Verwende nur Medien, die du für deinen Auftritt nutzen darfst.

### Auf dem Mac starten

Die Mac-Fassung ist für Apple Silicon ausgelegt. Für Import und Analyse brauchst du Python ab 3.12 sowie FFmpeg mit ffprobe. Prüfe vor einem Auftritt die Ausgabefläche, Audioquelle und vorbereiteten Medien ohne Netz.

Für den Quellbuild brauchst du außerdem Xcode mit macOS SDK, Node.js 24 ab 24.15 und pnpm 11.22.0.

    pnpm install --frozen-lockfile
    pnpm dev

Mit pnpm build erzeugst du den Produktionsbuild. Für die signierte Verteilung brauchst du eine eigene Apple-Entwickleridentität und eine explizite VJ_ENGINE_MAC_TEAM_ID.

### Eigene Schlüssel

Die lokale Wiedergabe braucht keinen API-Schlüssel. Wenn du optionale Anbieter verwendest, gelten deren Konditionen. Bei der Nutzung können Suchbegriffe oder Medien übertragen werden und Kosten entstehen. Die [Hinweise](docs/providers.md) erklären die Konfiguration.

## English

Prepare your own clips, cue them in preview and send them to a second display. Prepared playback works locally without provider keys. Only use media you have permission to show.

The macOS build targets Apple silicon. Install Python 3.12+ and FFmpeg with ffprobe for ingestion and analysis. Before a show, rehearse with the actual audio input, display and prepared media while offline.

To build from source, use Xcode with the macOS SDK, Node.js 24.15 or later in the 24.x line and pnpm 11.22.0. Run the commands above, then pnpm build for production. Signing requires your own Apple identity and VJ_ENGINE_MAC_TEAM_ID. See [optional providers](docs/providers.md) before enabling online features.

## License

VJ Engine is free software under the GNU General Public License, version 3 or any later version (GPL-3.0-or-later). See [LICENSE](LICENSE). It comes without warranty. Dependencies retain their respective licenses.
