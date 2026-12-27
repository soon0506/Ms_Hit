#!/bin/bash

# Sync script for copying web assets to iOS bundle www folder
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
ROOT_DIR="$SCRIPT_DIR/.."
WWW_DIR="$SCRIPT_DIR/MsHit/www"

echo "🔄 Syncing web app assets to iOS project www folder..."
mkdir -p "$WWW_DIR"

# Copy HTML, CSS, JS, Icons, Manifest, SW
cp "$ROOT_DIR/index.html" "$WWW_DIR/"
cp "$ROOT_DIR/manifest.json" "$WWW_DIR/"
cp "$ROOT_DIR/sw.js" "$WWW_DIR/"
cp -R "$ROOT_DIR/icons" "$WWW_DIR/"
cp -R "$ROOT_DIR/css" "$WWW_DIR/"
cp -R "$ROOT_DIR/js" "$WWW_DIR/"

echo "✅ Web app assets synced successfully to $WWW_DIR"
