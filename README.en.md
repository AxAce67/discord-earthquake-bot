# PWave

[日本語](README.md) | English

A Discord bot for earthquake and tsunami alerts in Japan. It posts one message per earthquake and keeps updating it as new information arrives. Messages are in Japanese by default; switch to English under "More settings" ("そのほかの設定") in `/quake settings`.

> [!WARNING]
> This is an unofficial bot. Information may be delayed, wrong or missing. Always check official sources such as the Japan Meteorological Agency (JMA) before making safety decisions.

## Features

- Reports detected shaking as "unconfirmed" before JMA publishes anything
- Announces Earthquake Early Warnings (alerts) and their cancellations
- Updates the same message from the first intensity report to the final details
- Also replies to the message for warnings and cancellations, because edits do not trigger notifications
- Announces tsunami warnings and advisories, along with changes and cancellations
- Mentions a role of your choice for strong earthquakes and tsunami warnings
- Displays messages in Japanese or English
- Can notify only when the prefectures you choose are affected, with the intensity or warning there shown first
- Recovers information missed while disconnected, and keeps reporting earthquakes from JMA data if P2PQuake goes down
- Draws maps of areas with many shaking reports, areas under an Earthquake Early Warning, intensities and hypocenters, overseas quakes and eruptions, and coasts under tsunami warnings, and updates them with every report (falls back to the Yahoo! JAPAN Weather & Disaster image)
- Sends the server owner a direct message, once, when alerts can no longer be delivered

## Notification stages

| Stage | Trigger | What is shown |
|---|---|---|
| Shaking detected | Analysis of reports from P2PQuake users | Unconfirmed. Changes to "no announcement" if JMA publishes nothing within 6 minutes |
| Warning | Earthquake Early Warning (alert) | Areas where strong shaking is expected. Predicted intensity and magnitude are not shown |
| Earthquake report | JMA announcement | Intensity, hypocenter, magnitude and tsunami status |

Weak earthquakes are often not detected from user reports. In that case, the JMA announcement is the first notification.

Shaking alerts are sent before any intensity is known, so the minimum intensity setting does not apply to them. You can turn them off with `/quake settings`.

### Region filter

Choose prefectures in `/quake settings` to receive only information that affects them. With none selected, the bot covers all of Japan.

- Earthquake reports are sent when the intensity in the chosen prefectures reaches the minimum intensity. Overseas earthquakes are not sent.
- Early warnings, tsunami alerts and shaking alerts are sent when their areas include a chosen prefecture.
- Once a message is posted, it keeps being updated even if later reports no longer match.

### Overseas earthquakes

JMA also announces large earthquakes and eruptions abroad. They are sent when the minimum intensity is "All earthquakes" and no prefectures are chosen. You can turn them off under "More settings" in `/quake settings`.

### Mentions

Choose a role and an intensity under "More settings" in `/quake settings`. The role is mentioned once when that intensity is reached. Early warnings count as intensity 5 Lower or above. For tsunamis, the role is mentioned for Tsunami Warnings and Major Tsunami Warnings.

Turn on "Allow anyone to @mention this role" in the role settings. The settings panel shows a warning if it is off.

### Tsunami

Tsunami warnings and advisories are posted separately from earthquakes. The same message is updated from issue to cancellation, with a reply when the level is raised or the alert is lifted. The minimum intensity setting does not affect them.

Tsunami information comes only from P2PQuake, so none arrives while P2PQuake is down.

## Setup

You need Node.js 24 or later and a bot created in the [Discord Developer Portal](https://discord.com/developers/applications).

```bash
npm install
cp .env.example .env        # Set DISCORD_TOKEN and DISCORD_CLIENT_ID
npm run register:commands   # Register slash commands
npm run dev
```

Invite the bot with the `bot` and `applications.commands` scopes and these permissions: View Channels, Send Messages, Embed Links, Read Message History and Attach Files (without Attach Files, our own map is not shown). Then run `/quake setup` in the channel that should receive alerts.

## Commands

| Command | Description | Required permission |
|---|---|---|
| `/quake setup` | Send alerts to the current channel | Manage Server |
| `/quake settings` | Set the channel, minimum intensity, regions, shaking and tsunami alerts, mentions and language | Manage Server |
| `/quake disable` | Turn alerts off | Manage Server |
| `/quake test` | Send a test alert | Manage Server |
| `/quake status` | Show the current settings | None |
| `/quake latest` | Show the latest earthquake on a map, with a menu of other recent ones | None |
| `/quake help` | Explain how to use the bot and what it sends | None |

## Configuration

Only `DISCORD_TOKEN` and `DISCORD_CLIENT_ID` are required. See [.env.example](.env.example) for all variables and their defaults.

| Variable | Description |
|---|---|
| `DATABASE_URL` | Path to the SQLite file |
| `LOG_LEVEL` | Log verbosity |
| `HEALTH_PORT` | Port of the HTTP server for monitoring (not started when empty) |
| `P2PQUAKE_LOG_INCOMING` | Set to `true` to log every incoming message |
| `YAHOO_IMAGE_RETRY_DELAYS_MS` | When to try fetching the image, in milliseconds after a report arrives |
| `JMA_POLL_INTERVAL_MS` | How often to check JMA data, in milliseconds |

## Running with Docker

```bash
docker build -t pwave .
docker run --rm --env-file .env -e DATABASE_URL=/data/pwave.sqlite -e HEALTH_PORT=8080 pwave node dist/scripts/register-commands.js
docker run -d --name pwave --restart unless-stopped --env-file .env \
  -e DATABASE_URL=/data/pwave.sqlite -e HEALTH_PORT=8080 -v pwave-data:/data pwave
```

Two copies running on one token send every alert twice. When updating, stop the old one before starting the new one.

- `/live` returns 200 while the process works (for the container health check).
- `/ready` returns 200 while both Discord and P2PQuake are connected, and 503 otherwise (for monitoring).

## Backups

The bot copies its database once a day to `backups/` next to it, and keeps seven days. To restore one, stop the bot, delete the `-wal` and `-shm` files of the database, and copy the backup over the database file.

## Development

```bash
npm run lint    # Type check
npm test        # Run tests
npm run build   # Compile to dist/
npm start       # Run the compiled bot
npm run timings # Time from announcement to post over the last 30 days
```

| Directory | Role |
|---|---|
| `src/sources` | Fetching from P2PQuake, JMA and Yahoo |
| `src/domain` | Matching earthquakes, deciding their stage and interpreting tsunami data |
| `src/services` | Receiving, merging and notifying |
| `src/storage` | SQLite persistence |
| `src/ui` | Discord message formatting (texts are in `src/ui/texts`) |
| `src/commands`, `src/interactions` | Slash commands |

## Data sources

- [Japan Meteorological Agency](https://www.jma.go.jp/bosai/map.html#contents=earthquake_map) (earthquake data, reformatted for display)
- [P2PQuake](https://www.p2pquake.net/) (earthquake, tsunami and early warning information is based on JMA announcements)
- [JMA multilingual dictionary](https://www.data.jma.go.jp/developer/multilingual.html) (English place names and safety advice, partly adapted)
- [Yahoo! JAPAN Weather & Disaster](https://typhoon.yahoo.co.jp/weather/jp/earthquake/list/) (fallback intensity maps)
- [JMA GIS data](https://www.data.jma.go.jp/developer/gis.html) and [intensity stations](https://www.data.jma.go.jp/eqev/data/intens-st/) (processed into `assets/`; rebuild with `scripts/build-map-assets.py`)
- [Natural Earth](https://www.naturalearthdata.com/) (world map, public domain; rebuilt by `scripts/build-world-map.py`)
- [Noto Sans JP](https://github.com/notofonts/noto-cjk) (map text, SIL Open Font License 1.1)

## License

The code is under the [MIT License](LICENSE). The map and station data in `assets/` are processed from JMA data, and the fonts are under the [SIL Open Font License 1.1](assets/fonts/OFL.txt).
