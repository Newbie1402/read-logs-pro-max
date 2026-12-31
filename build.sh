#!/bin/sh
# Build Log Viewer cho macOS, Windows và Linux
# Cần: go >= 1.22  (brew install go)
set -e
cd "$(dirname "$0")"

export PATH="$PATH:/opt/homebrew/bin:/usr/local/go/bin"
export PATH="$PATH:$(go env GOPATH)/bin"
mkdir -p dist

make_mac_app() { # $1: kiến trúc chip (arm64|amd64)
	app="dist/LogViewer.app"
	echo "==> Tạo macOS app bundle để ghim vào Dock..."
	rm -rf "$app"
	mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
	cp "dist/LogViewer-macOS-$1" "$app/Contents/MacOS/LogViewer.bin"
	cp macos/LogViewerLauncher.sh "$app/Contents/MacOS/LogViewer"
	cp macos/Info.plist "$app/Contents/Info.plist"
	if command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
		iconset="${TMPDIR:-/tmp}/LogViewer.iconset"
		rm -rf "$iconset"
		mkdir -p "$iconset"
		sips -s format png macos/LogViewer.svg --out "$iconset/icon_512x512.png" >/dev/null
		sips -z 16 16 "$iconset/icon_512x512.png" --out "$iconset/icon_16x16.png" >/dev/null
		sips -z 32 32 "$iconset/icon_512x512.png" --out "$iconset/icon_16x16@2x.png" >/dev/null
		sips -z 32 32 "$iconset/icon_512x512.png" --out "$iconset/icon_32x32.png" >/dev/null
		sips -z 64 64 "$iconset/icon_512x512.png" --out "$iconset/icon_32x32@2x.png" >/dev/null
		sips -z 128 128 "$iconset/icon_512x512.png" --out "$iconset/icon_128x128.png" >/dev/null
		sips -z 256 256 "$iconset/icon_512x512.png" --out "$iconset/icon_128x128@2x.png" >/dev/null
		sips -z 256 256 "$iconset/icon_512x512.png" --out "$iconset/icon_256x256.png" >/dev/null
		sips -z 512 512 "$iconset/icon_512x512.png" --out "$iconset/icon_256x256@2x.png" >/dev/null
		sips -z 1024 1024 "$iconset/icon_512x512.png" --out "$iconset/icon_512x512@2x.png" >/dev/null
		iconutil -c icns "$iconset" -o "$app/Contents/Resources/LogViewer.icns"
		rm -rf "$iconset"
	fi
	chmod +x "$app/Contents/MacOS/LogViewer" "$app/Contents/MacOS/LogViewer.bin"
	echo "==> Đã tạo $app"
}

make_windows_icon() {
	command -v sips >/dev/null 2>&1 || return 0
	command -v python3 >/dev/null 2>&1 || return 0
	tmp="${TMPDIR:-/tmp}/LogViewer-win-icon"
	rm -rf "$tmp"
	mkdir -p "$tmp"
	# cỡ nhỏ dùng BMP: Windows không phải chỗ nào cũng vẽ được PNG dưới 256px
	for size in 16 32 48 256; do
		sips -z "$size" "$size" -s format png macos/LogViewer.svg --out "$tmp/icon-$size.png" >/dev/null
		[ "$size" = 256 ] || sips -s format ico "$tmp/icon-$size.png" --out "$tmp/icon-$size.ico" >/dev/null
	done
	python3 - "$tmp" "dist/LogViewer.ico" <<'PY'
import os
import struct, sys
root = sys.argv[1]
sizes = (16, 32, 48, 256)
def load(size):
    if size == 256:
        return open(os.path.join(root, 'icon-256.png'), 'rb').read()
    ico = open(os.path.join(root, f'icon-{size}.ico'), 'rb').read()
    length, start = struct.unpack_from('<II', ico, 14)
    return ico[start:start + length]
images = [load(size) for size in sizes]
offset = 6 + 16 * len(images)
with open(sys.argv[2], 'wb') as f:
    f.write(struct.pack('<HHH', 0, 1, len(images)))
    for size, image in zip(sizes, images):
        f.write(struct.pack('<BBBBHHII', 0 if size == 256 else size, 0 if size == 256 else size, 0, 0, 1, 32, len(image), offset))
        offset += len(image)
    for image in images:
        f.write(image)
PY
	rm -rf "$tmp"
}

build_windows() {
	if command -v rsrc >/dev/null 2>&1 && [ -f dist/LogViewer.ico ]; then
		rsrc -manifest windows/LogViewer.manifest -ico dist/LogViewer.ico -o LogViewer_windows_amd64.syso
		cp LogViewer_windows_amd64.syso windows/ # commit file này: "Cai dat Windows.cmd" dùng để exe có icon
	elif command -v windres >/dev/null 2>&1 && [ -f dist/LogViewer.ico ]; then
		windres -O coff windows/LogViewer.rc -o LogViewer_windows_amd64.syso
	else
		echo "!!! Bản Windows sẽ KHÔNG có icon. Cài rsrc: go install github.com/akavel/rsrc@latest"
	fi
	GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w -H=windowsgui" -o dist/LogViewer-Windows-amd64.exe .
	rm -f LogViewer_windows_amd64.syso

	# gói gửi cho máy khác (cố ý không kèm .env vì chứa mật khẩu)
	bundle="dist/LogViewer-Windows"
	rm -rf "$bundle" "$bundle.zip"
	mkdir -p "$bundle"
	cp dist/LogViewer-Windows-amd64.exe "$bundle/LogViewer.exe"
	cp "windows/Cai dat.cmd" "$bundle/Cai dat.cmd"
	(cd dist && zip -qr LogViewer-Windows.zip LogViewer-Windows)
	rm -rf "$bundle"
}

make_linux_bundle() {
	arch="$1"
	bundle="dist/LogViewer-linux-$arch-app"
	rm -rf "$bundle" "dist/LogViewer-linux-$arch.tar.gz"
	mkdir -p "$bundle"
	cp "dist/LogViewer-linux-$arch" "$bundle/LogViewer"
	cp linux/LogViewer.desktop "$bundle/LogViewer.desktop"
	cp macos/LogViewer.svg "$bundle/LogViewer.svg"
	tar -C dist -czf "dist/LogViewer-linux-$arch.tar.gz" "LogViewer-linux-$arch-app"
}

case "${1:-all}" in
	all)
		;;
	mac-app|--mac-app|--dock)
		arch="$(go env GOARCH)" # đúng chip của máy đang build
		echo "==> Build macOS ($arch)..."
		go build -trimpath -ldflags="-s -w" -o "dist/LogViewer-macOS-$arch" .
		make_mac_app "$arch"
		exit 0
		;;
	*)
		echo "Dùng: $0 [all|mac-app]"
		exit 2
		;;
esac

echo "==> Build macOS (Apple Silicon)..."
GOOS=darwin GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o dist/LogViewer-macOS-arm64 .

echo "==> Build macOS (Intel)..."
GOOS=darwin GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o dist/LogViewer-macOS-amd64 .

echo "==> Build Windows (amd64)..."
	make_windows_icon
	build_windows

echo "==> Build Linux (amd64 - cho VPS)..."
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o dist/LogViewer-linux-amd64 .

echo "==> Build Linux (arm64)..."
GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o dist/LogViewer-linux-arm64 .
	make_linux_bundle amd64
	make_linux_bundle arm64

make_mac_app arm64

# chỉ copy template .env nếu dist/.env chưa tồn tại (không ghi đè cấu hình thật)
[ -f dist/.env ] || cp .env.example dist/.env

echo ""
echo "==> Xong! File trong dist/:"
ls -lh dist/
