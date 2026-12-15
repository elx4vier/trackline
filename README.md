# Trackline

![Trackline Icon](trackline-icon-512.png)

A GNOME Shell extension that displays the currently playing Spotify track and artist in the top panel.

**Spotify only.** Trackline targets a specific MPRIS media-player D-Bus service and does not support other players.

## Features

- Track title and artist with customizable formatting.
- Optional panel icon and playback progress indicator.
- Nine appearance presets.
- Configurable panel position and item order.
- Scrolling or ellipsized titles.
- Customizable mouse and scroll actions.
- Playback pause appearance options.
- Preferences in English, Portuguese, Spanish, French, and Russian.
- Optional clipboard copying through a configured click action.

## Compatibility

GNOME Shell 51.

## Installation

Run from the extension source directory:

```bash
gnome-extensions pack
gnome-extensions install trackline@xavier.zip
```

Then enable Trackline in the GNOME Extensions app.

## Clipboard

Trackline only writes track information to the clipboard when the configured copy action is triggered. It does not read clipboard contents.

## License

GPL-2.0-or-later. See [COPYING](COPYING).
