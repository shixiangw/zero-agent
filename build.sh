#!/bin/zsh
set -euo pipefail
cd "${0:A:h}"
version=$(plutil -extract CFBundleShortVersionString raw macos/Info.plist)
out="${1:-$PWD/.tmp/release/v$version}"
app="$out/Zero Agent.app"
resources="$app/Contents/Resources"
archive="$out/Zero-Agent-macOS-arm64.zip"
if [[ -e "$app" || -e "$archive" || -e "$out/zero-agent.html" ]]; then
    echo "输出文件已存在，请指定新的目录。" >&2
    exit 1
fi

mkdir -p "$app/Contents/MacOS" "$resources"
cp zero-agent.html "$out/"
cp macos/Info.plist "$app/Contents/"
cp macos/AppIcon.icns LICENSE "$resources/"

# 两版共用页面。桌面版替换平台脚本，禁止网页自行建立网络连接。
sed "s/connect-src https: http:/connect-src 'none'/" zero-agent.html | awk '
    /^<script id="platform">$/ {
        print
        while ((getline line < "macos/platform.js") > 0) print line
        skip = 1
        count++
        next
    }
    skip && /^<\/script>$/ { skip = 0 }
    !skip { print }
    END { if (skip || count != 1) exit 1 }
' > "$resources/index.html"
grep -q "connect-src 'none'" "$resources/index.html"
grep -q 'window.webkit.messageHandlers.zero' "$resources/index.html"

plutil -lint "$app/Contents/Info.plist"
xcrun swiftc -target arm64-apple-macos14.0 -swift-version 6 -Osize -whole-module-optimization \
    macos/*.swift -o "$app/Contents/MacOS/ZeroAgent"
codesign --force --options runtime --sign - "$app"
codesign --verify --deep --strict "$app"
ditto -c -k --keepParent --norsrc "$app" "$archive"
shasum -a 256 "$out/zero-agent.html" "$archive"
