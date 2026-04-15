# OSRS DPS Calc → Inventory Setups

A Chrome extension that exports gear loadouts from the [OSRS Wiki DPS Calculator](https://tools.runescape.wiki/osrs-dps) directly into RuneLite's [Inventory Setups](https://github.com/dillydill123/inventory-setups) plugin.

## How it works

The DPS calculator saves its state to the browser's IndexedDB via [localforage](https://localforage.github.io/localForage/). The extension reads that state, maps each equipment slot to the corresponding RuneLite WORN container index, and serialises the result as an `InventorySetupPortable` JSON object — the exact format that the Inventory Setups plugin's import dialog accepts.

## Usage

1. Open the [OSRS Wiki DPS Calculator](https://tools.runescape.wiki/osrs-dps)
2. Equip your gear in the calculator
3. Click **"Copy loadout to clipboard"** in the panel that appears in the bottom-right corner
4. In RuneLite, open **Inventory Setups** → click the green **import** button → **Import setup…** → paste

> **Note:** Only your equipped gear (weapon, armour, jewellery, ammo) is transferred. The inventory portion of the setup will be empty on import.

## Development

### Prerequisites

- Node.js 18+

### Setup

```bash
# 1. Generate the icons (only needed once, or after a clean)
npm run icons

# 2. Build the extension into dist/
npm run build

# 3. Build and create a distributable zip
npm run package
```

### Loading in Chrome

1. Open `chrome://extensions`
2. Enable **Developer mode** (toggle, top-right)
3. Click **Load unpacked** and select the `dist/` folder

After making changes to files in `src/`, re-run `npm run build` and click the refresh button on `chrome://extensions`.

### Project structure

```
├── src/
│   ├── manifest.json     # Extension manifest (MV3)
│   ├── content.js        # Injected into the DPS calc page; reads state & converts it
│   ├── popup.html        # Extension toolbar popup (usage instructions)
│   └── icons/            # PNG icons (16, 48, 128 px)
├── scripts/
│   ├── build.js          # Assembles src/ → dist/ and optionally zips
│   └── generate-icons.js # Generates icons/icon{16,48,128}.png (no external deps)
├── dist/                 # Built extension — load this folder in Chrome (gitignored)
└── package.json
```

## Data format reference

### DPS Calculator state (IndexedDB key: `dps-calc-state`)

```jsonc
{
  "loadouts": [
    {
      "name": "Loadout 1",
      "equipment": {
        "head":   { "id": 12931, "name": "Neitiznot faceguard", ... },
        "cape":   { "id": 21295, "name": "Infernal cape", ... },
        "neck":   null,
        "weapon": { "id": 12006, "name": "Abyssal tentacle", ... },
        "body":   { "id": 13236, "name": "Bandos chestplate", ... },
        "shield": null,
        "legs":   { "id": 13238, "name": "Bandos tassets", ... },
        "hands":  { "id": 7462,  "name": "Barrows gloves", ... },
        "feet":   { "id": 11840, "name": "Primordial boots", ... },
        "ring":   { "id": 11773, "name": "Berserker ring (i)", ... },
        "ammo":   null
      }
    }
  ],
  "selectedLoadout": 0
}
```

### Inventory Setups import format (`InventorySetupPortable`)

```jsonc
{
  "setup": {
    "inv": [ /* 28 slots, null = empty */ ],
    "eq":  [ /* 14 slots mapped to RuneLite WORN indices, null = empty */ ],
    "name": "Loadout 1",
    "hc": { "value": -16711936, "falpha": 0.0 }
    // ... other optional fields
  },
  "layout": []
}
```

#### Equipment slot index mapping

| RuneLite index | Slot   |
|:--------------:|--------|
| 0              | Head   |
| 1              | Cape   |
| 2              | Neck   |
| 3              | Weapon |
| 4              | Body   |
| 5              | Shield |
| 6              | *(unused)* |
| 7              | Legs   |
| 8              | Hands  |
| 9              | Feet   |
| 10             | Ring   |
| 11             | Ammo   |
| 12–13          | *(unused)* |

## Roadmap

- [ ] Import a RuneLite Inventory Setup into the DPS calculator (reverse direction)
- [ ] Loadout selector UI (choose which of the 4 loadouts to export)
- [ ] Carry over spell / prayer selection where applicable

## Related projects

- [dillydill123/inventory-setups](https://github.com/dillydill123/inventory-setups)
- [weirdgloop/osrs-dps-calc](https://github.com/weirdgloop/osrs-dps-calc)
