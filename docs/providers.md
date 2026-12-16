# Optionale Anbieter · Optional providers

Für den lokalen Livebetrieb kannst du die Schlüssel leer lassen. Kopiere bei Bedarf im Entwicklungsprojekt .env.example nach .env.local und trage nur eigene Schlüssel für die gewählten Dienste ein. Für die installierte App liegt .env.local im anwendungseigenen Benutzerdatenordner. Die Datei enthält Klartext. Beschränke den Zugriff auf dein Konto und teile sie nie mit einem Projekt, Supportbericht oder Git-Commit. Starte die App nach einer Änderung neu.

Local playback needs no provider credentials. For development, copy .env.example to .env.local in the project. For the installed build, use .env.local in the app's user data directory. Supply only your own keys. Restrict this plain-text file to your account, keep it out of Git and support logs, and restart the app. Requests may transfer search terms or media and may incur charges.

| Dienst / Service | Variable |
| --- | --- |
| Pexels | PEXELS_API_KEY |
| Pixabay | PIXABAY_API_KEY |
| Gemini | GEMINI_API_KEY |
