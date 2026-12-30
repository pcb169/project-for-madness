# Grand Prix Replay

A lightweight, full-screen Formula One replay display designed for a Raspberry Pi 5. It starts at the 2025 Monaco Grand Prix and lets you choose seasons from 2023 onward, select any available Grand Prix, or step through the season with the arrow buttons.

The **Activity** sidebar starts collapsed to keep the screensaver view minimal. Open it to see the app's current task and recent actions, including calendar lookup, race-data loading, GPS circuit tracing, and replay progress.

## Raspberry Pi setup

Use Raspberry Pi OS with its desktop environment and install Chromium:

```sh
sudo apt update
sudo apt install chromium
```

Clone this repository, then start the display from a terminal in the checkout:

```sh
./scripts/run-pi.sh
```

The script serves the static app on loopback and opens Chromium in kiosk mode. Press `Alt+F4` to close Chromium and return to the desktop. To start it automatically, add the command `bash -lc 'cd /path/to/project-for-madness && ./scripts/run-pi.sh'` to the desktop session's autostart settings.

The bundled 2025 Monaco replay works without an internet connection. Other seasons and Grand Prix weekends are loaded from OpenF1 and need network access; if their data is unavailable, the app reports that rather than drawing made-up race data.

## Data and replay notes

- `data/2025-monaco.json` bundles the 2025 Monaco replay for offline use: OpenF1 driver/team metadata and circuit GPS, plus Jolpica's lap times, starting grid, and positions recorded at lap crossings.
- The default event is the bundled 2025 Monaco Grand Prix. The season and event selectors can load other completed races from OpenF1 when online; only Monaco 2025 is bundled locally.
- The circuit outline is traced from real GPS samples for one clean lap. Driver dots move along that measured outline using the recorded lap times; positions update at recorded lap crossings. Between timing samples, dot movement is interpolated, **not** a continuous GPS replay.
- OpenF1 documents historical data as freely available from 2023 onward: [openf1.org/docs](https://openf1.org/docs/). Lap timing and crossing positions are from the [Jolpica F1 API](https://github.com/jolpica/jolpica-f1); the app credits both sources.

## Tests

Run the focused replay logic tests with Node.js 18 or newer:

```sh
node --test
```
