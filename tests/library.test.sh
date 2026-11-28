#!/bin/sh
# The offline library: the real backend on OpenWrt 23.05 (a container) with
# a USB drive (a Docker volume), against a stand-in for Kiwix's servers on
# this machine: its catalog and metalinks (written here, with good, bad and
# impossible checksums and sizes), the real x86-64 musl kiwix-tools 3.8.2
# and a small real archive (Alpine Linux docs, 3 MB) standing in for
# ready.gov. Both real files are downloaded once into .test-out/kiwix-cache
# and checked against pinned SHA-256s. Then the real kiwix-serve serves it.
# Needs Docker, python3 and (the first time) the internet.
#
# Run: sh tests/library.test.sh
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/.test-out/library"
CACHE="$ROOT/.test-out/kiwix-cache"
PORT=18582
READER=kiwix-tools_linux-x86_64-musl-3.8.2.tar.gz
READER_SHA=6a09e5e054b606f03d1705cfca4ddab90cb2417c9effeb8382acb6066843e1fa
ZIM=alpinelinux_en_all_maxi_2026-10.zim
ZIM_SHA=730ffb68af1b6a87636297f875c79446a820ab181180fed842a38c63bc68fff5

sha() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
mkdir -p "$CACHE"
[ -s "$CACHE/$READER" ] || curl -fsSL -o "$CACHE/$READER" "https://download.kiwix.org/release/kiwix-tools/$READER"
[ -s "$CACHE/$ZIM" ] || curl -fsSL -o "$CACHE/$ZIM" "https://download.kiwix.org/zim/other/$ZIM"
[ "$(sha "$CACHE/$READER")" = "$READER_SHA" ] || { echo "FAIL the cached reader is not Kiwix's"; exit 1; }
[ "$(sha "$CACHE/$ZIM")" = "$ZIM_SHA" ] || { echo "FAIL the cached archive is not Kiwix's"; exit 1; }

# The mirror. The container reaches it as host.docker.internal.
M="$OUT/mirror"
rm -rf "$OUT"
mkdir -p "$M/release/kiwix-tools" "$M/zim"
cp "$CACHE/$READER" "$M/release/kiwix-tools/"
cp "$CACHE/$ZIM" "$M/zim/fake_2026-10.zim"
SIZE=$(wc -c < "$CACHE/$ZIM" | tr -d ' ')
H=http://host.docker.internal:$PORT
mirror() { # $1=folder (a catalog) $2=size $3=sha256
	mkdir -p "$M/$1/catalog/v2"
	printf '<feed><entry><title>Test</title><link rel="http://opds-spec.org/acquisition/open-access" type="application/x-zim" href="%s/zim/fake_2026-10.zim.meta4" length="%s"/></entry></feed>\n' "$H/$1" "$2" > "$M/$1/catalog/v2/entries"
	mkdir -p "$M/$1/zim"
	printf '<metalink><file name="fake_2026-10.zim"><size>%s</size><hash type="sha-256">%s</hash></file></metalink>\n' "$2" "$3" > "$M/$1/zim/fake_2026-10.zim.meta4"
	cp "$CACHE/$ZIM" "$M/$1/zim/fake_2026-10.zim"
}
mirror good "$SIZE" "$ZIM_SHA"
mirror badsum "$SIZE" 0000000000000000000000000000000000000000000000000000000000000000
mirror huge 999999999999 "$ZIM_SHA"
# A reader whose bytes are not Kiwix's.
mkdir -p "$M/tampered/release/kiwix-tools"
cp "$CACHE/$READER" "$M/tampered/release/kiwix-tools/$READER"
printf 'x' >> "$M/tampered/release/kiwix-tools/$READER"

python3 -m http.server "$PORT" --bind 0.0.0.0 --directory "$M" >"$OUT/http.log" 2>&1 &
HTTP_PID=$!
# Keep the test's own exit status: waiting on the stopped server returns
# 143 (its SIGTERM), which would otherwise become the script's status.
# shellcheck disable=SC2154 # rc is set inside the trap
trap 'rc=$?; kill $HTTP_PID 2>/dev/null; wait $HTTP_PID 2>/dev/null || true; docker volume rm -f commshub-test-usb >/dev/null 2>&1 || true; exit $rc' EXIT
docker volume rm -f commshub-test-usb >/dev/null 2>&1 || true

docker run --rm --platform linux/amd64 --add-host host.docker.internal:host-gateway \
	-v commshub-test-usb:/mnt/usb -v "$ROOT/luci-app-commshub:/pkg:ro" -v "$ROOT/tests:/tests:ro" \
	-e H="$H" -e SIZE="$SIZE" -e ZIM_SHA="$ZIM_SHA" openwrt/rootfs:x86-64-23.05.6 sh -c '
set -u
fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=$((fail + 1)); }
check() { if eval "$1" >/dev/null 2>&1; then ok "$2"; else bad "$2"; fi; }
mkdir -p /var/lock /var/run
cp -R /pkg/root/. /
chmod 755 /usr/bin/commshub
sh /tests/fixtures/gl-router.sh /tmp/ecm
mkdir -p /var/state; touch /var/state/dnsmasqsec
. /tests/openwrt/retry.sh; retry opkg update >/dev/null 2>&1; retry opkg install curl >/dev/null 2>&1 || true
export COMMSHUB_ECM_DIR=/tmp/ecm COMMSHUB_NO_RELOAD=1 COMMSHUB_FOREGROUND=1 COMMSHUB_ARCH=x86_64
export COMMSHUB_KIWIX_RELEASES=$H/release/kiwix-tools COMMSHUB_KIWIX_CATALOG=$H/good
lib() { commshub library | jsonfilter -e "$1"; }
D=/mnt/usb/commshub

# Where the library may live.
COMMSHUB_DRIVE=/nowhere commshub library fetch ready.gov_en_all >/dev/null || true
check "[ \"\$(COMMSHUB_DRIVE=/nowhere lib @.problem)\" = no_drive ] && [ ! -e /nowhere ]" "no drive: nothing is downloaded, and the reason is given"
mkdir -p /tmp/fake-mount
COMMSHUB_DRIVE=/tmp/fake-mount commshub library reader >/dev/null || true
check "[ \"\$(COMMSHUB_DRIVE=/tmp/fake-mount lib @.problem)\" = no_drive ] && [ -z \"\$(ls /tmp/fake-mount)\" ]" "a folder in the router'"'"'s own memory is not a drive (an unplugged drive'"'"'s mount point)"
check "[ \"\$(lib @.drive)\" = /mnt/usb ]" "the USB drive is found"

# The reader.
COMMSHUB_KIWIX_RELEASES=$H/tampered/release/kiwix-tools commshub library reader >/dev/null || true
check "[ \"\$(lib @.problem)\" = checksum ] && [ ! -e \$D/bin/kiwix-serve ] && [ ! -e \$D/tmp/reader.tar.gz ]" "a reader whose bytes are not Kiwix'"'"'s is refused and deleted"
commshub library reader >/dev/null
check "[ -x \$D/bin/kiwix-serve ] && [ \"\$(lib @.reader)\" = 3.8.2 ] && [ \"\$(lib @.problem)\" = \"\" ]" "the reader installs from Kiwix'"'"'s build, checked against the pinned hash"
check "\$D/bin/kiwix-serve --version | grep -q 3.8.2" "and runs"
check "[ ! -e \$D/tmp/reader.tar.gz ]" "the download is cleaned up"
COMMSHUB_ARCH=mips commshub library reader >/dev/null || true
check "[ \"\$(lib @.problem)\" = unsupported ]" "a processor Kiwix has no build for is reported, not guessed"

# Archives.
for n in ../etc/passwd "ready.gov_en_all;reboot" ready.gov_xx_all; do
	commshub library fetch "$n" >/dev/null 2>&1 || true
done
check "[ ! -e \$D/library ] || [ -z \"\$(ls \$D/library)\" ]" "names not in the list (paths, shell characters, unknown) are refused"
COMMSHUB_KIWIX_CATALOG=$H/huge commshub library fetch ready.gov_en_all >/dev/null
check "[ \"\$(lib @.problem)\" = no_space ] && [ ! -e \$D/library/ready.gov_en_all.zim.part ]" "an archive bigger than the free space is not started"
COMMSHUB_KIWIX_CATALOG=$H/badsum commshub library fetch ready.gov_en_all >/dev/null
check "[ \"\$(lib @.problem)\" = checksum ] && [ ! -e \$D/library/ready.gov_en_all.zim ] && [ ! -e \$D/library/ready.gov_en_all.zim.part ]" "an archive whose checksum does not match is deleted, never used"
COMMSHUB_KIWIX_CATALOG=$H/nothing-here commshub library fetch ready.gov_en_all >/dev/null
check "[ \"\$(lib @.problem)\" = catalog ]" "a catalog without the archive says so"
# A download cut short: the first 1 MB is there; the rest is resumed.
mkdir -p $D/library
curl -fsS -r 0-1048575 -o $D/library/ready.gov_en_all.zim.part $H/good/zim/fake_2026-10.zim
commshub library fetch ready.gov_en_all >/dev/null
check "[ \"\$(sha256sum \$D/library/ready.gov_en_all.zim | cut -d\" \" -f1)\" = \"\$ZIM_SHA\" ]" "a download cut short is resumed and completed (checksum right)"
check "[ \"\$(lib @.archives[0].installed)\" = true ] && [ \"\$(lib @.archives[0].date)\" = 2026-10 ] && [ \"\$(lib @.archives[0].size)\" = $SIZE ] && [ \"\$(lib @.problem)\" = \"\" ]" "status lists the archive with its date and size"
check "grep -q \"^sha256=730ffb68\" \$D/library/ready.gov_en_all.meta" "its checksum is kept beside it"

# Served only while the hub is on.
check "! commshub library ready" "hub off: the library is not served"
commshub on >/dev/null
check "commshub library ready && [ \"\$(commshub library files)\" = \$D/library/ready.gov_en_all.zim ]" "hub on: ready, with the archive"
check "[ \"\$(uci -q get firewall.commshub_library.dest_port)\" = 8481 ]" "the open network may reach the library'"'"'s port"
check "grep -q \"Read offline</h2>\" /var/run/commshub/www/index.html && grep -qF \"href=\\\"http://192.168.20.1:8481/content/ready.gov_en_all\\\"\" /var/run/commshub/www/index.html" "the welcome page links to it"
# The real reader, run the way the service runs it.
$D/bin/kiwix-serve --port=8481 --blockexternal --nodatealiases --skipInvalid --ipConnectionLimit=8 --threads=2 $(commshub library files) >/tmp/kiwix.log 2>&1 &
K=$!
i=0; until curl -fsS -o /dev/null http://127.0.0.1:8481/ 2>/dev/null || [ $i -ge 20 ]; do sleep 1; i=$((i + 1)); done
check "curl -fsSL http://127.0.0.1:8481/content/ready.gov_en_all | grep -qi alpine" "kiwix-serve serves the archive at the page'"'"'s link"
check "[ \"\$(lib @.running)\" = true ]" "status says the library is being served"
kill $K 2>/dev/null; wait $K 2>/dev/null

commshub library remove ready.gov_en_all >/dev/null
check "[ ! -e \$D/library/ready.gov_en_all.zim ] && [ ! -e \$D/library/ready.gov_en_all.meta ] && ! grep -q \"Read offline\" /var/run/commshub/www/index.html" "remove: the archive goes, and the page stops listing it"
check "! commshub library ready" "no archive left: the library is not served"
commshub off >/dev/null

[ "$fail" = 0 ] && echo && echo "all checks passed"
[ "$fail" = 0 ] || { echo; echo "$fail check(s) failed"; exit 1; }
'
