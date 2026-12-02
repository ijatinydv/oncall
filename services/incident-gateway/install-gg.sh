#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p .local/bin
curl -fsSL https://github.com/grft-dev/graftcode-gateway/releases/download/v1.5.2/gg_linux_amd64.tar.gz -o .local/gg.tar.gz
tar -xzf .local/gg.tar.gz -C .local/bin --strip-components=1 bin/gg
rm .local/gg.tar.gz
chmod +x .local/bin/gg
.local/bin/gg --help >/dev/null
