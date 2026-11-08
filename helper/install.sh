#!/bin/sh
# Install the Atlas Helper on this Mac (macOS 11 or later, Apple silicon or Intel).
#   sh helper/install.sh                      register for the Atlas copy in this folder and any other copy a browser has loaded
#   sh helper/install.sh <extension-id> [...]  also register specific extension IDs
# Chrome (or Edge, Brave, Chromium, Vivaldi, Arc) then starts the helper by itself when Atlas needs a solve; it stays
# open while you play a hand and closes a minute after the last solve. Uses only tools that ship with macOS.
set -e
# The real path (no symlinks such as /tmp -> /private/tmp): Chrome derives the extension ID from it.
here="$(cd "$(dirname "$0")" && pwd -P)"
root="$(dirname "$here")"
dest="$HOME/Applications/Atlas Helper"
support="$HOME/Library/Application Support"
name="com.pokernowatlas.helper"

# 1. The helper: the universal binary shipped in this folder, or a local build when working from source.
if [ -f "$here/atlas-helper" ]; then bin="$here/atlas-helper"
elif command -v cargo >/dev/null; then cargo build --release --manifest-path "$here/Cargo.toml"; bin="$here/target/release/atlas-helper"
else echo "No helper binary here and Rust is not installed. Download the release ZIP, which includes the helper."; exit 1
fi
mkdir -p "$dest"
cp "$bin" "$dest/atlas-helper"
chmod 755 "$dest/atlas-helper"
# A file unzipped from a download carries a quarantine flag that would stop Chrome from starting it.
xattr -dr com.apple.quarantine "$dest" 2>/dev/null || true
if ! check="$("$dest/atlas-helper" --check 2>/dev/null)"; then
  echo "This Mac could not run the helper. It needs macOS 11 (Big Sur) or later."; exit 1
fi
# Low priority, so a long solve never makes the Mac lag.
cat > "$dest/atlas-helper-launch" <<EOF
#!/bin/sh
exec /usr/bin/nice -n 10 "$dest/atlas-helper" "\$@"
EOF
chmod 755 "$dest/atlas-helper-launch"

# 2. Limits sized to this Mac (at most 12 GB and 16 cores; 40% of memory; all but two cores). An existing file is kept,
#    except a thread count an earlier install chose for this Mac (at most 12 then), which is raised to today's.
config="$support/Atlas Helper/config.json"
ram=$(( $(sysctl -n hw.memsize) / 1073741824 )); cores=$(sysctl -n hw.ncpu)
threads=$(( cores - 2 )); [ "$threads" -gt 16 ] && threads=16; [ "$threads" -lt 1 ] && threads=1
earlier=$(( cores - 2 )); [ "$earlier" -gt 12 ] && earlier=12; [ "$earlier" -lt 1 ] && earlier=1
if [ ! -f "$config" ]; then
  mkdir -p "$support/Atlas Helper"
  mem=$(( ram * 4 / 10 )); [ "$mem" -gt 12 ] && mem=12; [ "$mem" -lt 1 ] && mem=1
  printf '{\n  "memoryGb": %s,\n  "threads": %s,\n  "maxSeconds": 120\n}\n' "$mem" "$threads" > "$config"
elif [ "$threads" -gt "$earlier" ] && grep -Eq "\"threads\": *$earlier([^0-9]|\$)" "$config"; then
  sed -i '' -E "s/(\"threads\": *)$earlier([^0-9]|\$)/\1$threads\2/" "$config"
fi

# 3. Which copies of Atlas may use it. Chrome derives an unpacked extension's ID from its folder path, so the copy
#    next to this folder is known before it is even loaded; copies the browsers already list are added too.
ids="$*"
if [ -f "$root/extension/manifest.json" ]; then
  ids="$ids $(printf '%s' "$root/extension" | shasum -a 256 | cut -c1-32 | tr '0-9a-f' 'a-p')"
fi
ids="$ids $(osascript -l JavaScript <<'JS' 2>/dev/null || true
ObjC.import('Foundation');
const home=$.NSHomeDirectory().js,fm=$.NSFileManager.defaultManager;
const read=p=>{const s=$.NSString.stringWithContentsOfFileEncodingError(p,$.NSUTF8StringEncoding,null);return s.isNil()?null:s.js;};
const ls=p=>{const a=fm.contentsOfDirectoryAtPathError(p,null);return a.isNil()?[]:ObjC.deepUnwrap(a);};
const found=[];
for(const b of ['Google/Chrome','Google/Chrome Beta','Google/Chrome Canary','Chromium','Microsoft Edge','BraveSoftware/Brave-Browser','Vivaldi','Arc/User Data']){
  const base=home+'/Library/Application Support/'+b;
  for(const profile of ls(base))for(const file of ['Secure Preferences','Preferences']){
    const text=read(base+'/'+profile+'/'+file);if(!text)continue;
    let settings={};try{settings=(JSON.parse(text).extensions||{}).settings||{};}catch(e){continue;}
    for(const id of Object.keys(settings)){
      const dir=settings[id].path,manifest=dir&&read(dir+'/manifest.json');
      try{if(manifest&&JSON.parse(manifest).name==='PokerNow Atlas'&&found.indexOf(id)<0)found.push(id);}catch(e){}
    }
  }
}
found.join(' ');
JS
)"
ids="$(printf '%s\n' $ids | grep -E '^[a-p]{32}$' | sort -u | tr '\n' ' ')"
[ -n "$ids" ] || { echo "No PokerNow Atlas found. Load the extension folder in Chrome first, or pass its ID."; exit 1; }
origins="$(for id in $ids; do printf '"chrome-extension://%s/",' "$id"; done | sed 's/,$//')"

# 4. Register with every Chromium browser on this Mac (Chrome always).
registered=""
for browser in "Google/Chrome" "Google/Chrome Beta" "Google/Chrome Canary" "Chromium" "Microsoft Edge" "BraveSoftware/Brave-Browser" "Vivaldi" "Arc/User Data"; do
  base="$support/$browser"
  [ -d "$base" ] || [ "$browser" = "Google/Chrome" ] || continue
  mkdir -p "$base/NativeMessagingHosts"
  cat > "$base/NativeMessagingHosts/$name.json" <<EOF
{
  "name": "$name",
  "description": "PokerNow Atlas helper: local solver on this Mac",
  "path": "$dest/atlas-helper-launch",
  "type": "stdio",
  "allowed_origins": [$origins]
}
EOF
  label="${browser%/User Data}"; label="${label#Google/}"; label="${label#BraveSoftware/}"; [ "$label" = "Chrome" ] && label="Google Chrome"
  registered="$registered, ${label%-Browser}"
done

echo "Atlas Helper installed in $dest"
echo "Browsers: ${registered#, }"
echo "Allowed Atlas copies: $ids"
echo "This Mac: $("$dest/atlas-helper" --check 2>/dev/null || printf '%s' "$check")"
echo "Limits can be changed in $config"
echo "If you move the Atlas folder later, press Reload in chrome://extensions and run this script again."
