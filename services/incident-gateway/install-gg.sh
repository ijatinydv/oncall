#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p .local/bin
curl -fsSL https://github.com/grft-dev/graftcode-gateway/releases/download/v1.5.2/gg_linux_amd64.tar.gz -o .local/gg.tar.gz
printf '%s  %s\n' 'd3d7be689657179dae535367defe29070cdfb2d6dd5d70bb58fa792cac0c1cec' '.local/gg.tar.gz' | sha256sum -c -
tar -xzf .local/gg.tar.gz -C .local/bin --strip-components=1 bin/gg
rm .local/gg.tar.gz
chmod +x .local/bin/gg
.local/bin/gg --help >/dev/null
