#!/bin/sh
# Build luci-app-commshub_<version>-r<release>_all.ipk without the OpenWrt
# SDK. The package is architecture independent (shell, Lua, JavaScript), so
# this works on any Linux or macOS machine with tar and gzip.
#
# An .ipk here is a gzipped tar of ./debian-binary, ./data.tar.gz and
# ./control.tar.gz (opkg reads both this and the SDK's ar format).
#
# Usage: scripts/build-ipk.sh [output-dir]
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
PKG=luci-app-commshub
SRC="$ROOT/$PKG"
VERSION=$(sed -n 's/^PKG_VERSION:=//p' "$SRC/Makefile")
# COMMSHUB_RELEASE: another release number (tests/install.test.sh makes
# a newer package of the same files to upgrade to).
RELEASE=${COMMSHUB_RELEASE:-$(sed -n 's/^PKG_RELEASE:=//p' "$SRC/Makefile")}
OUT=${1:-"$ROOT/dist"}

export COPYFILE_DISABLE=1   # no macOS ._ files in the archives
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/data/www" "$WORK/control" "$OUT"
OUT=$(cd "$OUT" && pwd)
IPK="$OUT/${PKG}_${VERSION}-r${RELEASE}_all.ipk"

cp -R "$SRC/root/." "$WORK/data/"
[ -d "$SRC/htdocs" ] && cp -R "$SRC/htdocs/." "$WORK/data/www/"
find "$WORK/data" -type f -exec chmod 644 {} +
find "$WORK/data" -type d -exec chmod 755 {} +
chmod 755 "$WORK/data/usr/bin/commshub" "$WORK/data/etc/init.d/commshub" "$WORK/data/etc/uci-defaults/"* \
	"$WORK/data/usr/libexec/rpcd/luci.commshub"
# Root only, to be safe.
chmod 600 "$WORK/data/etc/config/commshub"

SIZE=$(du -sk "$WORK/data" | cut -f1)
cat > "$WORK/control/control" <<CTRL
Package: $PKG
Version: ${VERSION}-r${RELEASE}
Depends: libc, luci-base
Source: https://github.com/chaffed/luci-app-commshub
SourceName: $PKG
License: MIT
Section: luci
Architecture: all
Installed-Size: $((SIZE * 1024))
Description: Comms Hub - turns a GL.iNet / OpenWrt router into a neighborhood emergency hub: an open, filtered Wi-Fi network for texting, calling and email, with a cached local information page.
CTRL
# Files opkg keeps (as <name>-opkg beside them) when they were changed.
printf '/etc/config/commshub\n' > "$WORK/control/conffiles"

cat > "$WORK/control/postinst" <<'POST'
#!/bin/sh
[ -n "$IPKG_INSTROOT" ] && exit 0
for f in /etc/uci-defaults/80_commshub; do
	[ -f "$f" ] && ( . "$f" ) && rm -f "$f"
done
exit 0
POST
cat > "$WORK/control/prerm" <<'PRERM'
#!/bin/sh
[ -n "$IPKG_INSTROOT" ] && exit 0
[ "$1" = upgrade ] && exit 0
/etc/init.d/commshub stop 2>/dev/null
/etc/init.d/commshub disable 2>/dev/null
# Switch the hub off: remove its network, Wi-Fi, DHCP and firewall
# sections and put hardware acceleration back as it was.
/usr/bin/commshub revert >/dev/null 2>&1
exit 0
PRERM
cat > "$WORK/control/postrm" <<'POSTRM'
#!/bin/sh
[ -n "$IPKG_INSTROOT" ] && exit 0
rm -f /tmp/luci-indexcache* 2>/dev/null
rm -rf /tmp/luci-modulecache 2>/dev/null
/etc/init.d/rpcd reload 2>/dev/null
# GL.iNet admin panel: drop the panel module from nginx's memory.
if [ -d /usr/lib/oui-httpd/rpc ] && [ -s /var/run/nginx.pid ] && [ -x /usr/sbin/nginx ]; then
	/usr/sbin/nginx -s reload 2>/dev/null
fi
exit 0
POSTRM
chmod 755 "$WORK/control/postinst" "$WORK/control/prerm" "$WORK/control/postrm"

# GNU tar and bsdtar spell "owned by root" differently.
if tar --version 2>/dev/null | grep -q GNU; then
	TAROPTS="--owner=0 --group=0 --numeric-owner --format=gnu"
else
	TAROPTS="--uid 0 --gid 0 --numeric-owner --format=gnutar"
fi
# shellcheck disable=SC2086
( cd "$WORK/data" && tar $TAROPTS -czf ../data.tar.gz . )
# shellcheck disable=SC2086
( cd "$WORK/control" && tar $TAROPTS -czf ../control.tar.gz . )
echo "2.0" > "$WORK/debian-binary"
# shellcheck disable=SC2086
( cd "$WORK" && tar $TAROPTS -cf - ./debian-binary ./data.tar.gz ./control.tar.gz | gzip -n > "$IPK" )

echo "$IPK"
