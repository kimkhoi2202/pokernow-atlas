#!/bin/sh
# Remove the Atlas Helper. Atlas falls back to the browser solver (turn and river only).
rm -f "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.pokernowatlas.helper.json"
rm -rf "$HOME/Applications/Atlas Helper"
echo "Atlas Helper removed. Settings in ~/Library/Application Support/Atlas Helper were kept."
