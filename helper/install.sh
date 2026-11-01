#!/bin/sh
# Install the Atlas Helper for Chrome on this Mac.
#   sh helper/install.sh              build (if Rust is installed) and register for every Atlas copy in Chrome
#   sh helper/install.sh <extension-id> [...]   register specific extension IDs
# Chrome then starts the helper by itself whenever Atlas needs a solve; nothing stays running in between.
set -e
here="$(cd "$(dirname "$0")" && pwd)"
dest="$HOME/Applications/Atlas Helper"
hosts="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
name="com.pokernowatlas.helper"

if [ -f "$here/atlas-helper" ]; then bin="$here/atlas-helper"            # prebuilt copy shipped in a release
else
  command -v cargo >/dev/null || { echo "Rust is not installed and no prebuilt helper is here."; exit 1; }
  cargo build --release --manifest-path "$here/Cargo.toml"
  bin="$here/target/release/atlas-helper"
fi

mkdir -p "$dest" "$hosts"
cp "$bin" "$dest/atlas-helper"
chmod 755 "$dest/atlas-helper"
xattr -d com.apple.quarantine "$dest/atlas-helper" 2>/dev/null || true
# Low priority, so a long solve never makes the Mac lag.
cat > "$dest/atlas-helper-launch" <<EOF
#!/bin/sh
exec /usr/bin/nice -n 10 "$dest/atlas-helper" "\$@"
EOF
chmod 755 "$dest/atlas-helper-launch"
[ -f "$HOME/Library/Application Support/Atlas Helper/config.json" ] || {
  mkdir -p "$HOME/Library/Application Support/Atlas Helper"
  printf '{\n  "memoryGb": 12,\n  "threads": 12,\n  "maxSeconds": 120\n}\n' > "$HOME/Library/Application Support/Atlas Helper/config.json"
}

# Chrome only lets the listed extension IDs talk to the helper. Find every unpacked "PokerNow Atlas".
ids="$*"
if [ -z "$ids" ]; then
  ids="$(/usr/bin/python3 - <<'PY'
import json, os, glob
found = set()
for prefs in glob.glob(os.path.expanduser('~/Library/Application Support/Google/Chrome/*/Secure Preferences')):
    try: settings = json.load(open(prefs)).get('extensions', {}).get('settings', {})
    except Exception: continue
    for ext_id, info in settings.items():
        path = info.get('path', '')
        try: manifest = json.load(open(os.path.join(path, 'manifest.json')))
        except Exception: continue
        if manifest.get('name') == 'PokerNow Atlas': found.add(ext_id)
print(' '.join(sorted(found)))
PY
)"
fi
[ -n "$ids" ] || { echo "No PokerNow Atlas found in Chrome. Load the extension first, or pass its ID."; exit 1; }
origins="$(for id in $ids; do printf '"chrome-extension://%s/",' "$id"; done | sed 's/,$//')"
cat > "$hosts/$name.json" <<EOF
{
  "name": "$name",
  "description": "PokerNow Atlas helper: local solver on this Mac",
  "path": "$dest/atlas-helper-launch",
  "type": "stdio",
  "allowed_origins": [$origins]
}
EOF
echo "Atlas Helper installed in $dest"
echo "Allowed extensions: $ids"
echo "Limits: $HOME/Library/Application Support/Atlas Helper/config.json"
