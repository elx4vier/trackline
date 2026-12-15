# Trackline

Trackline displays the current track and artist in the GNOME top panel, with a playback-progress outline. It includes configurable mouse actions, scrolling behavior, appearance presets, and an optional action to copy the displayed track information to the clipboard.

The current implementation targets one MPRIS media-player D-Bus service; it is not a general-purpose controller for every MPRIS-compatible player.

## Features

- Track title and artist, with configurable order and separators
- Optional panel icon and playback-progress outline
- Nine appearance presets
- Configurable panel position and item order
- Scrolling or ellipsized long titles
- Configurable click, double-click, middle-click, right-click, and scroll-wheel actions
- Playback pause appearance options
- English, Portuguese, Spanish, French, and Russian preferences
- Optional clipboard writing of the displayed track information, triggered by a user-configured click action

## Compatibility

GNOME Shell 50 is the only version currently declared in the extension metadata. Other versions should not be considered supported until they have been tested.

## Build and install

Run the following from the extension source directory on a GNOME system:

```bash
gnome-extensions pack
gnome-extensions install trackline@xavier.zip
```

Then enable Trackline in the Extensions app. The pack command compiles the GSettings schema before creating the ZIP archive.

## Clipboard behavior

Trackline writes the currently displayed track information to the clipboard only when the user selects the configured copy action. It does not read clipboard contents.

## License

GPL-2.0-or-later. See `COPYING`.
