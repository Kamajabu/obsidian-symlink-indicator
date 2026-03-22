# Symlink Indicator

An [Obsidian](https://obsidian.md) plugin that visually distinguishes symlinked files and folders in the file explorer.

![Desktop only](https://img.shields.io/badge/desktop-only-orange)

## Features

- **Visual indicators** — symlinked items appear in italic with accent color
- **Link icon** — optional icon next to symlinked entries (toggleable)
- **Broken symlink detection** — broken symlinks are highlighted in red with a different icon
- **Hover tooltip** — shows the resolved symlink target path
- **Context menu actions** — "Reveal symlink target in Finder" and "Copy symlink target path"
- **Decoration depth** — choose between decorating only symlink entry points or all their children too

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| Display icon | On | Show a link icon next to symlinked items |
| Decoration depth | Symlinks + children | **Symlinks only**: decorate symlink entry points. **Symlinks + children**: also decorate all files and folders inside symlinked directories |

## Installation

### From Obsidian Community Plugins

1. Open Settings → Community plugins
2. Search for "Symlink Indicator"
3. Install and enable

### Manual

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/Kamajabu/obsidian-symlink-indicator/releases)
2. Create a folder `symlink-indicator` in your vault's `.obsidian/plugins/` directory
3. Copy the downloaded files into that folder
4. Enable the plugin in Settings → Community plugins

## Requirements

- **Desktop only** — this plugin uses Node.js `fs` to detect symlinks, which is not available on mobile

## License

[MIT](LICENSE)
