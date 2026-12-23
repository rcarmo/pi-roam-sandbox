#!/bin/sh
# Usage: open.sh URL [rexweb view flags]
set -eu
url=${1:?usage: open.sh URL [rexweb view flags]}
shift
exec rexweb view "$url" --label 'Pi Roam' "$@"
