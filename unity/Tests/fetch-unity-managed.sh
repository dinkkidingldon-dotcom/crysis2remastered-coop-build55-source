#!/usr/bin/env bash
# Fetches Editor/Data/Managed/UnityEngine (the engine and editor assemblies) out of the public
# GameCI Unity editor image, without Docker and without a Unity licence: the editor layer is
# streamed and only that folder is written to disk. For the checks that compile and run the game
# scripts outside Unity (Virit.Game.Check, Virit.Editor.Compile).
#   unity/Tests/fetch-unity-managed.sh [out-dir]          default: unity/Tests/.unity-managed
# Environment: UNITY_IMAGE_TAG (default ubuntu-<ProjectVersion>-base-3);
#              REGISTRY (default registry-1.docker.io; a Docker Hub mirror such as mirror.gcr.io works too)
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=${1:-$here/.unity-managed}
ver=$(sed -n 's/^m_EditorVersion: //p' "$here/../ProjectSettings/ProjectVersion.txt" | tr -d '\r')
tag=${UNITY_IMAGE_TAG:-ubuntu-$ver-base-3}
reg=${REGISTRY:-registry-1.docker.io}
repo=unityci/editor
auth=()
if [ "$reg" = registry-1.docker.io ]; then
  token=$(curl -fsSL "https://auth.docker.io/token?service=registry.docker.io&scope=repository:$repo:pull" \
    | python3 -c 'import json, sys; print(json.load(sys.stdin)["token"])')
  auth=(-H "Authorization: Bearer $token")
fi
accept='application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json'
get() { curl -fsSL --retry 6 --retry-delay 20 --retry-all-errors "${auth[@]}" -H "Accept: $accept" "https://$reg/v2/$repo/$1"; }
# the image index -> the linux/amd64 manifest -> its largest layer (the editor)
pick='import json, sys
d = json.load(sys.stdin)
if "manifests" in d:
    print("manifest", next(m["digest"] for m in d["manifests"] if m.get("platform", {}).get("os") == "linux" and m.get("platform", {}).get("architecture") == "amd64"))
else:
    print("layer", max(d["layers"], key=lambda l: l["size"])["digest"])'
read -r what digest < <(get "manifests/$tag" | python3 -c "$pick")
if [ "$what" = manifest ]; then read -r what digest < <(get "manifests/$digest" | python3 -c "$pick"); fi
echo "unity $ver: streaming layer $digest from $reg/$repo:$tag"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
get "blobs/$digest" | tar -xz -C "$tmp" --wildcards 'opt/unity/Editor/Data/Managed/UnityEngine/*.dll'
rm -rf "$out"
mkdir -p "$(dirname "$out")"
mv "$tmp/opt/unity/Editor/Data/Managed/UnityEngine" "$out"
echo "$(ls "$out" | wc -l) assemblies in $out"
