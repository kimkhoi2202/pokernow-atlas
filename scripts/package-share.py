"""Package the installable Atlas build: the extension, licences and solver source only.

No recording connection, no recorded hands, no evidence screenshots. Cloud backup is connected
afterwards with the recording file, which is shared privately and never packaged.
Usage: python3 scripts/package-share.py   ->   dist/PokerNow-Atlas-<version>.zip
"""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import json
import re
import subprocess

project = Path(__file__).resolve().parents[1]
version = json.loads((project / 'extension' / 'manifest.json').read_text())['version']
(project / 'dist').mkdir(exist_ok=True)
target = project / 'dist' / f'PokerNow-Atlas-{version}.zip'
top = Path('PokerNow Atlas')

GUIDE = f"""# PokerNow Atlas {version}

Atlas tracks your PokerNow hands and recommends a play whenever it is your turn, saying how it got there:
- Chart: preflop starting charts (heads-up and full tables, shove-or-fold when short), with exact raise sizes.
- Complex: a solved strategy for heads-up spots after the flop.
- Multiway: with three or more players, the average chips of each play against every player's likely hands.
- Simple: your equity against the other players' likely hands, compared with the price to call.
The Model tray shows it all on a 13×13 grid of starting hands. Atlas never bets for you.

## Install

1. Unzip this file somewhere you will keep it (moving the folder later breaks the install).
2. In Chrome open chrome://extensions and turn on **Developer mode** (top right).
3. Choose **Load unpacked** and select the `extension` folder inside `PokerNow Atlas`.
4. Open or reload a PokerNow game. The Atlas button appears under PokerNow's sound, pause and stop buttons.

To update to a newer copy, replace the folder's files, press **Reload** on Atlas in chrome://extensions once,
then reload your PokerNow tab.
Do not press Remove: that deletes your recorded hands. If you use the Mac helper, run its install again (below).

## What it does

- Records every hand you play into this Chrome profile. The toolbar icon opens the journal.
- Follows each hand from the table as it is dealt and saves it that way, so neither advice nor the journal waits for
  PokerNow's hand log. It fetches the log once each hand is over, checks it against what it saw, and keeps the log.
  There is nothing to press.
- Keeps an error log (no cards in it) on the journal's **Settings** page; with the Mac helper it is also written to
  `~/Library/Logs/Atlas Helper/atlas.log`, which Console.app can open.
- The card always opens out of the Atlas button. Its Settings hold the solver model and the card's look; **All settings**
  opens the journal's Settings page for the rest (backup, the Mac helper, the error log, table data).

## Cloud backup (shared archive)

Khoi sends you the recording file privately (not by email or a public link). Then:

1. Click the Atlas toolbar icon to open the journal, and open **Settings** (top right).
2. Under Backup, choose **Connect recording file…** and select the file.
3. Enter your **Username**.

Until then, hands stay in this Chrome only and the journal says "Cloud connection not configured".
- Recommendations come from a real solver running on your computer, with each player's range starting from the
  preflop chart for their seat and adjusted to the hands seen at the table. They are a model, not a guarantee.
  Atlas never bets for you.

## Mac helper (optional, recommended)

The helper is a small app that lets Atlas use more of your Mac: flop strategies (two bet sizes), four bet sizes on
the turn, much faster solves, and the error log on disk. Chrome starts it by itself when you play; it keeps the street
it just solved, so a later decision on that street comes at once (an unusual bet size is first read as the closest size
it solved, and then solved exactly), starts the next street while the other player decides, and closes a minute after
the last solve. Nothing needs starting, also after a restart. Atlas works without
it. After updating Atlas, run the install again so the helper matches (the journal's Settings says *Update available* until then).

Works on any Mac with macOS 11 (Big Sur) or later, Apple silicon or Intel, in Chrome, Edge, Brave, Chromium,
Vivaldi or Arc. Windows and Linux are not supported yet; there Atlas uses its browser solver only.

1. Load the extension first (above), from the folder where it will stay.
2. Open Terminal, type `sh ` (with a space), drag `helper/install.sh` from this folder into the window, press Return.
3. Reload the PokerNow tab. The journal's **Settings** then shows *Mac helper: Connected*, and the Model tray says **Solved on: Mac helper**.

It sizes itself to your Mac (at most 12 GB and 16 cores, never more than 40% of memory or all but two cores), at low priority.
Limits are in `~/Library/Application Support/Atlas Helper/config.json`; `"threads"` may be raised to every core. If you move the Atlas folder, press
Reload in chrome://extensions and run the install again. `sh helper/uninstall.sh` removes it.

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
    # The Mac helper: source, installer and the prebuilt universal binary (Apple silicon and Intel, macOS 11+),
    # built by helper/build-universal.sh, so the friend needs no Rust.
    for path in sorted((project / 'helper').rglob('*')):
        rel = path.relative_to(project)
        if path.is_file() and 'target' not in rel.parts and not any(part.startswith('.') for part in rel.parts):
            add(archive, path, rel)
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
    archs = subprocess.run(['lipo', '-archs', str(project / 'helper' / 'atlas-helper')], capture_output=True, text=True).stdout.split()
    assert sorted(archs) == ['arm64', 'x86_64'], f'helper/atlas-helper must be universal; run helper/build-universal.sh ({archs})'
print(target)
