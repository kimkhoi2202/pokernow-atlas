"""Package the installable Atlas build: the extension, licences and solver source only.

No recording connection, no recorded hands, no evidence screenshots. Cloud backup is connected
afterwards with the recording file, which is shared privately and never packaged.
Usage: python3 scripts/package-share.py   ->   dist/PokerNow-Atlas-<version>.zip
"""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import json
import re

project = Path(__file__).resolve().parents[1]
version = json.loads((project / 'extension' / 'manifest.json').read_text())['version']
(project / 'dist').mkdir(exist_ok=True)
target = project / 'dist' / f'PokerNow-Atlas-{version}.zip'
top = Path('PokerNow Atlas')

GUIDE = f"""# PokerNow Atlas {version}

Atlas tracks your PokerNow hands and recommends a play whenever it is your turn, saying how it got there:
- Chart: preflop starting charts (heads-up and full tables), with exact raise sizes.
- Complex: a solved strategy for heads-up spots after the flop.
- Simple: your equity against the other players' likely hands, compared with the price to call.
Atlas never bets for you.

## Install

1. Unzip this file somewhere you will keep it (moving the folder later breaks the install).
2. In Chrome open chrome://extensions and turn on **Developer mode** (top right).
3. Choose **Load unpacked** and select the `extension` folder inside `PokerNow Atlas`.
4. Open or reload a PokerNow game. The Atlas button appears under PokerNow's sound, pause and stop buttons.

To update to a newer copy, replace the folder's files and press **Reload** on Atlas in chrome://extensions.
Do not press Remove: that deletes your recorded hands.

## What it does

- Records every hand you play into this Chrome profile. The toolbar icon opens the journal.

## Cloud backup (shared archive)

Khoi sends you the recording file privately (not by email or a public link). Then:

1. Click the Atlas toolbar icon to open the journal, and open **Archive**.
2. Choose **Connect recording file…** and select the file.
3. Enter your **Username**.

Until then, hands stay in this Chrome only and the journal says "Cloud connection not configured".
- Recommendations come from a real solver running on your computer, using ranges estimated from the
  hands seen at the table. They are a model, not a guarantee. Atlas never bets for you.

## Mac helper (optional, recommended)

The helper is a small app that lets Atlas use more of your Mac: flop recommendations, more bet sizes,
and turn solves in about a second instead of twenty. Chrome starts it by itself when needed.

1. Load the extension first (above).
2. Open Terminal, type `sh ` (with a space), drag `helper/install.sh` from this folder into the window, press Return.
3. Reload the PokerNow tab. In the Model tray, **Solved on** says *Mac helper*.

It uses at most 12 GB of memory and 12 cores at low priority. Limits are in
`~/Library/Application Support/Atlas Helper/config.json`. `sh helper/uninstall.sh` removes it.

## Licence

Atlas includes postflop-solver (AGPL-3.0-or-later). The complete solver source is in `solver/`,
and the licence is in `LICENSE`.
"""


def add(archive, path, name):
    archive.write(path, top / name)


with ZipFile(target, 'w', ZIP_DEFLATED) as archive:
    for path in sorted((project / 'extension').rglob('*')):
        rel = path.relative_to(project)
        if path.is_file() and not any(part.startswith('.') for part in rel.parts):
            add(archive, path, rel)
    # The Mac helper: source, installer and a prebuilt Apple-silicon binary (Rust is not required).
    for path in sorted((project / 'helper').rglob('*')):
        rel = path.relative_to(project)
        if path.is_file() and 'target' not in rel.parts and not any(part.startswith('.') for part in rel.parts):
            add(archive, path, rel)
    add(archive, project / 'helper' / 'target' / 'release' / 'atlas-helper', 'helper/atlas-helper')
    for path in sorted((project / 'solver').rglob('*')):
        rel = path.relative_to(project)
        if path.is_file() and 'target' not in rel.parts and not any(part.startswith('.') for part in rel.parts):
            add(archive, path, rel)
    add(archive, project / 'LICENSE', 'LICENSE')
    archive.writestr(str(top / 'README.md'), GUIDE)
    names = archive.namelist()
    assert not any(part.startswith('.') for name in names for part in Path(name).parts)
    assert not any('connection' in name or name.endswith(('.env', '.env.local')) for name in names)
    assert not any(n.startswith(str(top / x)) for n in names for x in ('UI Evidence', 'Live Demo', 'Decision Demo', 'convex', 'scripts'))
    for name in names:
        if name.endswith(('.js', '.json', '.html', '.md', '.rs', '.toml')):
            text = archive.read(name).decode('utf8', 'ignore')
            assert not re.search(r'atlas_[A-Za-z0-9_-]{40,}', text), name
    assert str(top / 'extension/manifest.json') in names and str(top / 'extension/solver/atlas_solver_bg.wasm') in names
print(target)
