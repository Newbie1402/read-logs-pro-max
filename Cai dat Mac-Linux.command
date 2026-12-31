#!/bin/sh
# Bấm đúp (Mac) hoặc chạy: sh "Cai dat Mac-Linux.command"
# Tự nhận diện máy → build từ source → cài → tạo icon. Chạy lại để cập nhật, cấu hình cũ được giữ.
set -eu
cd "$(dirname "$0")"
trap '[ $? -eq 0 ] || printf "\n!!! Cài chưa xong. Chụp màn hình này gửi cho người đưa app.\n"' EXIT

GO_VERSION=1.27.1 # đổi phiên bản thì đổi cả sha256 bên dưới (https://go.dev/dl) và trong file cài Windows
export PATH="$PATH:/opt/homebrew/bin:/usr/local/go/bin"

os=$(uname -s | tr '[:upper:]' '[:lower:]')
arch=$(uname -m)
# Terminal chạy qua Rosetta vẫn báo x86_64
[ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ] && arch=arm64
case "$arch" in
	x86_64) arch=amd64 ;;
	aarch64) arch=arm64 ;;
esac
echo "==> Máy này: $os/$arch"

go_ok() {
	minor=$(go env GOVERSION 2>/dev/null | sed -n 's/^go1\.\([0-9]*\).*/\1/p')
	[ "${minor:-0}" -ge 22 ]
}

if ! go_ok; then
	case "$os-$arch" in
		darwin-arm64) sum=ee215d57e0ec269c60cc9ceca68e6bda321ba9ee5afe24f4b0988703c2d87d12 ;;
		darwin-amd64) sum=8f8f52c6649542cf027bbc9b9c68d1ec042f9f34808a40413f0b8b3f66f3caa4 ;;
		linux-amd64) sum=63d339f0da5ab53635a56f2490a7984dfe12dfcff22ad749f63edaf590168445 ;;
		linux-arm64) sum=3450b45a3f9ee8568792736a5c5e70a1f2e9b36c35a8f74958c03e51d7d92bec ;;
		*) echo "Chưa hỗ trợ máy $os/$arch"; exit 1 ;;
	esac
	# để trong thư mục source: không đụng vào máy, xóa source là sạch
	tools="$PWD/.go-toolchain"
	if [ ! -x "$tools/$GO_VERSION/go/bin/go" ]; then
		echo "==> Máy chưa có Go, tải bản dùng tạm (khoảng 70 MB, chỉ lần đầu)..."
		mkdir -p "$tools/$GO_VERSION"
		curl -fL --retry 3 --progress-bar -o "$tools/go.tar.gz" "https://go.dev/dl/go$GO_VERSION.$os-$arch.tar.gz"
		if command -v sha256sum >/dev/null 2>&1; then
			got=$(sha256sum "$tools/go.tar.gz" | cut -d' ' -f1)
		else
			got=$(shasum -a 256 "$tools/go.tar.gz" | cut -d' ' -f1)
		fi
		[ "$got" = "$sum" ] || { echo "File Go tải về bị hỏng, hãy chạy lại."; exit 1; }
		tar -C "$tools/$GO_VERSION" -xzf "$tools/go.tar.gz"
		rm -f "$tools/go.tar.gz"
	fi
	export PATH="$tools/$GO_VERSION/go/bin:$PATH"
	export GOROOT="$tools/$GO_VERSION/go" GOPATH="$tools/path" GOCACHE="$tools/cache" GOFLAGS=-modcacherw
fi

if [ "$os" = darwin ]; then
	sh ./build.sh mac-app
	dest="$HOME/Applications/LogViewer" # thư mục riêng: .env và cache nằm cạnh app
	app="$dest/LogViewer.app"
	mkdir -p "$dest"
	pkill -f "$app/Contents/MacOS/LogViewer.bin" 2>/dev/null || true
	rm -rf "$app"
	cp -R dist/LogViewer.app "$app"
	xattr -cr "$app" # source tải từ mạng có cờ quarantine, file chép ra bị dính theo
	ln -sfn "$app" "$HOME/Desktop/Log Viewer.app" || echo "Không tạo được icon ở Desktop, mở app tại: $dest"
else
	dest="$HOME/.local/share/LogViewer"
	menu="$HOME/.local/share/applications"
	mkdir -p "$dest" "$menu"
	echo "==> Build Linux..."
	CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "$dest/LogViewer.new" .
	pkill -f "$dest/LogViewer" 2>/dev/null || true
	mv -f "$dest/LogViewer.new" "$dest/LogViewer"
	cp macos/LogViewer.svg "$dest/LogViewer.svg"
	sed -e "s|^Exec=.*|Exec=\"$dest/LogViewer\"|" -e "s|^Icon=.*|Icon=$dest/LogViewer.svg|" \
		linux/LogViewer.desktop > "$menu/LogViewer.desktop"
fi

# có kèm .env thì chép giúp, không ghi đè cấu hình đang dùng
if [ -f .env ] && [ ! -f "$dest/.env" ]; then
	cp .env "$dest/.env"
	chmod 600 "$dest/.env"
fi

echo ""
if [ "$os" = darwin ]; then
	echo "==> Xong! Icon \"Log Viewer\" nằm ở Desktop, kéo vào Dock nếu muốn."
	open "$app"
else
	echo "==> Xong! Tìm \"Log Viewer\" trong menu ứng dụng."
fi
