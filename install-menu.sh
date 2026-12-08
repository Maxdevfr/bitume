#!/usr/bin/env bash
# Ajoute BITUME au menu des applications de l'utilisateur (~/.local/share/applications). Réversible : supprimer le fichier .desktop.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/.local/share/applications"
mkdir -p "$DEST"
cat > "$DEST/bitume.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=BITUME
Comment=Simulation de conduite réaliste
Exec=$DIR/lancer.sh
Path=$DIR
Icon=$DIR/assets/icon.svg
Terminal=false
Categories=Game;Simulation;
EOF
update-desktop-database "$DEST" 2>/dev/null || true
echo "BITUME ajouté au menu des applications ($DEST/bitume.desktop)."
