#!/bin/sh
# Installs the new Oversells version when Docker Hub cannot be reached
# ("failed to fetch oauth token ... connection refused").
# The new app image is built on top of the installed one, which already holds
# Ubuntu and Node.js; only the Ubuntu and npm package mirrors are needed.
#   sh desktop/update-offline.sh
set -eu
cd "$(dirname "$0")/.."

docker image inspect oversells-app:latest >/dev/null 2>&1 || {
  echo "Oversells hali oʻrnatilmagan: birinchi oʻrnatish uchun Docker Hub kerak."
  exit 1
}
export OVERSELLS_BACKUP_DIR="${OVERSELLS_BACKUP_DIR:-$HOME/Documents/Oversells zaxira}"
mkdir -p "$OVERSELLS_BACKUP_DIR"

# Always build on the same base (the image installed before the first offline
# update), so the images do not pile up on each other with every update.
docker image inspect oversells-app:offline-base >/dev/null 2>&1 ||
  docker tag oversells-app:latest oversells-app:offline-base

# Ghostscript in the TeX image (text as curves for CorelDRAW): added on top of the installed
# image when it is missing; needs only the Ubuntu package mirror.
if docker image inspect oversells-texlive:latest >/dev/null 2>&1 &&
  ! docker run --rm --network none --entrypoint sh oversells-texlive:latest -c 'command -v gs' >/dev/null 2>&1; then
  echo "TeX obraziga Ghostscript qoʻshilmoqda..."
  printf 'FROM oversells-texlive:latest\nUSER root\nRUN apt-get update && apt-get install -y --no-install-recommends ghostscript && rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/*\nUSER tex\n' |
    docker build -t oversells-texlive:latest - || echo "Ghostscript qoʻshilmadi (internet?): egri chiziqli PDF boʻlmaydi, qolgani ishlaydi."
fi

echo "Yangi versiya yigʻilmoqda (bir necha daqiqa)..."
OVERSELLS_BASE_IMAGE=oversells-app:offline-base OVERSELLS_NODE_IMAGE=oversells-app:offline-base \
  docker compose -f docker-compose.desktop.yml build app
docker compose -f docker-compose.desktop.yml up -d --no-build
docker image prune -f >/dev/null 2>&1 || true
echo "Tayyor: yangi versiya ishga tushdi."
