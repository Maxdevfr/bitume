#!/usr/bin/env bash
# Lance BITUME : serveur HTTP local + navigateur.
#  - Chromium/Chrome/Brave/Edge : fenêtre « application » avec un profil dédié (donc processus propre, options GPU appliquées,
#    réglages et records conservés d'une session à l'autre) ;
#  - sinon : navigateur par défaut (xdg-open).
# Port stable (8765 par défaut) pour que le stockage local du navigateur (réglages, meilleurs tours, fantômes) soit retrouvé.
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-8765}"
PY=$(command -v python3 || command -v python)
if [ -z "$PY" ]; then echo "Python 3 est requis (sudo dnf install python3)."; exit 1; fi

is_bitume() { curl -sf -o /dev/null --max-time 2 "http://localhost:$1/src/main.js"; }

SRV=""; LOG=""
if is_bitume "$PORT"; then
  echo "Un serveur BITUME tourne déjà sur le port $PORT : il est réutilisé."
else
  LOG=$(mktemp)
  "$PY" ./serve.py --port "$PORT" --no-browser >"$LOG" 2>&1 &
  SRV=$!
  trap '[ -n "$SRV" ] && kill "$SRV" 2>/dev/null; [ -n "$LOG" ] && rm -f "$LOG"' EXIT INT TERM
  URLLINE=""
  for _ in $(seq 1 60); do
    URLLINE=$(grep -o 'http://localhost:[0-9]*/' "$LOG" | head -1)
    [ -n "$URLLINE" ] && break
    sleep 0.1
  done
  if [ -z "$URLLINE" ]; then echo "Le serveur n'a pas démarré :"; cat "$LOG"; exit 1; fi
  PORT=$(echo "$URLLINE" | sed 's/.*:\([0-9]*\)\/.*/\1/')
fi
URL="http://localhost:$PORT/"
echo "BITUME → $URL"

stay_alive() {
  # le navigateur a rendu la main sans que la fenêtre soit fermée : on garde le serveur actif
  if [ -n "$SRV" ]; then echo "Serveur actif — Ctrl+C pour arrêter."; wait "$SRV"; fi
}

PROFILE="${XDG_CACHE_HOME:-$HOME/.cache}/bitume/browser-profile"
for B in chromium-browser chromium google-chrome-stable google-chrome brave-browser microsoft-edge; do
  if command -v "$B" >/dev/null 2>&1; then
    mkdir -p "$PROFILE"
    echo "Navigateur : $B (profil dédié : $PROFILE)"
    T0=$(date +%s)
    "$B" --user-data-dir="$PROFILE" --app="$URL" --start-maximized --ozone-platform-hint=auto \
         --ignore-gpu-blocklist --enable-gpu-rasterization --enable-zero-copy \
         --autoplay-policy=no-user-gesture-required --disable-features=Translate \
         --no-first-run --no-default-browser-check >/dev/null 2>&1
    T1=$(date +%s)
    if [ $((T1 - T0)) -lt 5 ]; then stay_alive; fi   # transmis à une instance existante : le serveur doit rester
    exit 0                                            # fenêtre fermée par l'utilisateur : on arrête (trap)
  fi
done

( xdg-open "$URL" >/dev/null 2>&1 || "$PY" -m webbrowser "$URL" >/dev/null 2>&1 )
echo "Le jeu s'ouvre dans votre navigateur par défaut."
stay_alive
