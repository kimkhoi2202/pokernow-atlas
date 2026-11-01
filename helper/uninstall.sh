#!/bin/sh
# Remove the Atlas Helper. Atlas falls back to the browser solver (turn and river) and the Simple guide.
for browser in "Google/Chrome" "Google/Chrome Beta" "Google/Chrome Canary" "Chromium" "Microsoft Edge" "BraveSoftware/Brave-Browser" "Vivaldi" "Arc/User Data"; do
  rm -f "$HOME/Library/Application Support/$browser/NativeMessagingHosts/com.pokernowatlas.helper.json"
done
rm -rf "$HOME/Applications/Atlas Helper"
echo "Atlas Helper removed. Settings in ~/Library/Application Support/Atlas Helper were kept."
