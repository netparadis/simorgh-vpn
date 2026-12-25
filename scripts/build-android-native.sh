#!/usr/bin/env bash
# Builds the native parts of the Android app from source with the Android NDK:
#   libxray.so / libsingbox.so  (the cores, as executables)  and  libhev-socks5-tunnel.so
# usage: scripts/build-android-native.sh "arm64-v8a x86_64"
set -euo pipefail
ABIS="${1:-arm64-v8a x86_64}"
XRAY_VERSION="${XRAY_VERSION:-v26.12.22}"
SINGBOX_VERSION="${SINGBOX_VERSION:-v1.14.11}"
HEV_VERSION="${HEV_VERSION:-}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/android/app/src/main/jniLibs"
NDK="${ANDROID_NDK_LATEST_HOME:-${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}}"
[ -d "$NDK" ] || { echo "Android NDK not found"; exit 1; }
TC="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin"
WORK="$(mktemp -d)"
echo "NDK: $NDK"; go version

git clone -q --depth 1 -b "$XRAY_VERSION" https://github.com/XTLS/Xray-core "$WORK/xray"
git clone -q --depth 1 -b "$SINGBOX_VERSION" https://github.com/SagerNet/sing-box "$WORK/sing-box"
git clone -q --recursive --depth 1 ${HEV_VERSION:+-b "$HEV_VERSION"} https://github.com/heiher/hev-socks5-tunnel "$WORK/hev"

for ABI in $ABIS; do
  case "$ABI" in
    arm64-v8a) GOARCH=arm64; CC="$TC/aarch64-linux-android24-clang" ;;
    x86_64) GOARCH=amd64; CC="$TC/x86_64-linux-android24-clang" ;;
    *) echo "unsupported ABI $ABI"; exit 1 ;;
  esac
  mkdir -p "$OUT/$ABI"
  echo "== xray ($ABI)"
  (cd "$WORK/xray" && CGO_ENABLED=1 GOOS=android GOARCH=$GOARCH CC="$CC" go build -trimpath -buildvcs=false -ldflags "-s -w -buildid= -checklinkname=0" -o "$OUT/$ABI/libxray.so" ./main)
  echo "== sing-box ($ABI)"
  (cd "$WORK/sing-box" && CGO_ENABLED=1 GOOS=android GOARCH=$GOARCH CC="$CC" go build -trimpath -buildvcs=false \
     -tags "with_gvisor,with_quic,with_wireguard,with_utls,with_clash_api,badlinkname,tfogo_checklinkname0" \
     -ldflags "-s -w -buildid= -checklinkname=0 -X github.com/sagernet/sing-box/constant.Version=${SINGBOX_VERSION#v}" \
     -o "$OUT/$ABI/libsingbox.so" ./cmd/sing-box)
done

echo "== hev-socks5-tunnel"
"$NDK/ndk-build" -C "$WORK/hev" NDK_PROJECT_PATH=. APP_BUILD_SCRIPT=Android.mk NDK_APPLICATION_MK=Application.mk \
  APP_ABI="$ABIS" APP_PLATFORM=android-24 NDK_LIBS_OUT="$WORK/hevlibs" NDK_OUT="$WORK/hevobj" -j"$(nproc)" >/dev/null
for ABI in $ABIS; do cp "$WORK/hevlibs/$ABI/libhev-socks5-tunnel.so" "$OUT/$ABI/"; done
ls -la "$OUT"/*/
rm -rf "$WORK"
