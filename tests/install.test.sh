#!/bin/sh
# The package as people get it: the .ipk, installed with opkg on a clean
# OpenWrt 23.05 (a container made to look like a GL-BE9300), then upgraded
# to a newer release, removed and installed again. Installing changes
# nothing on the router; settings survive an upgrade; removing the package
# while the hub is on puts the router back as it was. Needs Docker.
#
# Run: sh tests/install.test.sh
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/.test-out/install"   # inside the repo: Docker Desktop on macOS does not share the system temp folder
rm -rf "$OUT"
mkdir -p "$OUT"
VERSION=$(sed -n 's/^PKG_VERSION:=//p' "$ROOT/luci-app-commshub/Makefile")
RELEASE=$(sed -n 's/^PKG_RELEASE:=//p' "$ROOT/luci-app-commshub/Makefile")
sh "$ROOT/scripts/build-ipk.sh" "$OUT" >/dev/null
COMMSHUB_RELEASE=$((RELEASE + 1)) sh "$ROOT/scripts/build-ipk.sh" "$OUT" >/dev/null

docker run --rm --platform linux/amd64 -v "$OUT:/dist:ro" -v "$ROOT/tests:/tests:ro" -e VERSION="$VERSION" -e RELEASE="$RELEASE" openwrt/rootfs:x86-64-23.05.6 sh -c '
fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=$((fail + 1)); }
check() { if eval "$1" >/dev/null 2>&1; then ok "$2"; else bad "$2"; fi; }
this=/dist/luci-app-commshub_${VERSION}-r${RELEASE}_all.ipk
newer=/dist/luci-app-commshub_${VERSION}-r$((RELEASE + 1))_all.ipk
mkdir -p /var/lock /var/run
sh /tests/fixtures/gl-router.sh /tmp/ecm
# No network stack to restart in this container.
export COMMSHUB_ECM_DIR=/tmp/ecm COMMSHUB_NO_RELOAD=1 COMMSHUB_FOREGROUND=1
snap() { for c in network wireless dhcp firewall; do uci export $c; done | md5sum; }
BEFORE=$(snap)
. /tests/openwrt/retry.sh
retry opkg update >/dev/null 2>&1 || { echo "FAIL opkg update (no network?)"; exit 1; }

retry opkg install "$this" >/tmp/install.log 2>&1 || { cat /tmp/install.log; echo "FAIL the package does not install"; exit 1; }
check "opkg list-installed | grep -q \"^luci-app-commshub - ${VERSION}-r${RELEASE}\$\"" "clean install: ${VERSION}-r${RELEASE} installs with its dependencies"
check "[ \"\$(commshub status | jsonfilter -e @.version)\" = \"$VERSION\" ]" "clean install: the program says it is $VERSION"
check "[ \"\$(commshub status | jsonfilter -e @.on)\" = false ]" "clean install: the hub is off"
check "[ \"\$(snap)\" = \"$BEFORE\" ]" "clean install: the router'"'"'s network, Wi-Fi, DHCP and firewall are untouched"
check "ls /etc/rc.d/ | grep -q commshub" "clean install: the service is set to start with the router"
check "[ ! -e /etc/uci-defaults/80_commshub ]" "clean install: the first-run script ran"
check "[ -s /usr/share/luci/menu.d/luci-app-commshub.json ] && [ -s /usr/share/rpcd/acl.d/luci-app-commshub.json ] && [ -x /usr/libexec/rpcd/luci.commshub ]" "clean install: LuCI menu, permissions and rpcd plugin are in place"
check "[ -s /www/views/gl-sdk4-ui-commshub.common.js ] && [ -s /usr/share/oui/menu.d/commshub.json ] && [ -s /usr/lib/oui-httpd/rpc/commshub ]" "clean install: the GL.iNet panel files are in place"

uci set commshub.main.ssid="Maple Street"
uci commit commshub
commshub on >/dev/null
check "[ \"\$(uci -q get wireless.commshub2g.ssid)\" = \"Maple Street\" ]" "switched on with a changed network name"
ON=$(snap)

opkg install "$newer" >/tmp/upgrade.log 2>&1 || cat /tmp/upgrade.log
check "opkg list-installed | grep -q \"^luci-app-commshub - ${VERSION}-r$((RELEASE + 1))\$\"" "upgrade: a newer release installs over it"
check "[ \"\$(uci -q get commshub.main.ssid)\" = \"Maple Street\" ] && [ \"\$(uci -q get commshub.main.enabled)\" = 1 ]" "upgrade: settings are kept, and the hub stays on"
check "[ \"\$(snap)\" = \"$ON\" ] && [ \"\$(commshub status | jsonfilter -e @.on)\" = true ]" "upgrade: the open network is left as it was"
check "! ls /etc/config/ | grep -q -- -opkg" "upgrade: no stray -opkg copies of the settings are left"
check "ls /etc/rc.d/ | grep -q commshub" "upgrade: the service is still set to start"

opkg remove luci-app-commshub >/tmp/remove.log 2>&1 || cat /tmp/remove.log
check "[ ! -e /usr/bin/commshub ] && [ ! -e /www/views/gl-sdk4-ui-commshub.common.js ] && ! ls /etc/rc.d/ | grep -q commshub" "remove: the program, the service and the pages are gone"
check "[ \"\$(snap)\" = \"$BEFORE\" ]" "remove while on: network, Wi-Fi, DHCP and firewall are back byte for byte"
check "[ \"\$(cat /tmp/ecm/gl_front_end_ipv4_stop)\" = 0 ]" "remove while on: hardware acceleration is back on"
check "[ \"\$(uci -q get commshub.main.ssid)\" = \"Maple Street\" ] && [ \"\$(uci -q get commshub.main.enabled)\" = 0 ]" "remove: the settings stay, with the hub set to off"
opkg install "$this" >/tmp/again.log 2>&1 || cat /tmp/again.log
check "[ \"\$(uci -q get commshub.main.ssid)\" = \"Maple Street\" ] && [ \"\$(commshub status | jsonfilter -e @.on)\" = false ] && [ \"\$(snap)\" = \"$BEFORE\" ]" "install again: picks up the kept settings and stays off"

[ "$fail" = 0 ] && echo && echo "all checks passed"
[ "$fail" = 0 ] || { echo; echo "$fail check(s) failed"; exit 1; }
'
