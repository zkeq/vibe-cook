#!/usr/bin/env bash
# Keep Android's CNB feed in sync with the signed GitHub release, without copying signing keys.
set -euo pipefail
tag=${CNB_BRANCH:?missing release tag}
[[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
version=${tag#v}
base="https://github.com/zkeq/vibe-cook/releases/download/$tag"
mkdir -p native/release
mkdir native/release/mirror
cd native/release/mirror

fetch() {
  curl --proto '=https' --proto-redir '=https' -fsSL --connect-timeout 10 --max-time 180 "$base/$1" -o "$1"
}

# Tag pushes may arrive before the GitHub build starts.
for attempt in {1..60}; do
  if fetch SHA256SUMS.txt; then break; fi
  if [[ $attempt == 60 ]]; then exit 1; fi
  sleep 20
done
# Only allow flat asset names from the release job's "sha256sum ./*" output.
while read -r digest path; do
  [[ $digest =~ ^[0-9a-f]{64}$ && $path =~ ^\./[a-zA-Z0-9][a-zA-Z0-9._-]*$ ]] || exit 1
  name=${path#./}
  [[ $name != SHA256SUMS.txt ]] || exit 1
  fetch "$name" || { sleep 5; fetch "$name"; }
done < SHA256SUMS.txt
sha256sum --strict -c SHA256SUMS.txt
test -s "Vibe-Cook-$version-android.apk"
test -s update-darwin-universal.json
test -s update-windows-amd64.json
