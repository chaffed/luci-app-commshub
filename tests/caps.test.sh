#!/bin/sh
# Speed caps and the daily data budget, in two parts.
#  A. The real backend on OpenWrt 23.05 (a container made to look like a
#     GL-BE9300): the caps chain it writes and fw4 loads, Android's metered
#     hint, and the budget's arithmetic with the traffic counters stood in
#     for (exact numbers): adding up, a firewall restart, midnight, a
#     reboot, strict caps at 100%, lifting them.
#  B. Real traffic (a Debian container, network namespaces for a phone,
#     the router and a server): the rules part A wrote, loaded as written,
#     hold a download to the cap, the strict cap to its lower rate, and the
#     counters count what went through. (Caps set high for B so it runs in
#     seconds.)
# Needs Docker (part B runs --privileged for network namespaces).
#
# Run: sh tests/caps.test.sh
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/.test-out/caps"
rm -rf "$OUT"
mkdir -p "$OUT"

echo "A. the backend"
docker run --rm --platform linux/amd64 --cap-add NET_ADMIN \
	-v "$ROOT/luci-app-commshub:/pkg:ro" -v "$ROOT/tests:/tests:ro" -v "$OUT:/out" openwrt/rootfs:x86-64-23.05.6 sh -c '
set -u
fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=$((fail + 1)); }
check() { if eval "$1" >/dev/null 2>&1; then ok "$2"; else bad "$2"; fi; }
mkdir -p /var/lock /var/run /var/state
cp -R /pkg/root/. /
chmod 755 /usr/bin/commshub
sh /tests/fixtures/gl-router.sh /tmp/ecm
export COMMSHUB_ECM_DIR=/tmp/ecm COMMSHUB_NO_RELOAD=1 COMMSHUB_FOREGROUND=1
firewall() { fw4 print 2>/dev/null > /tmp/fw.nft && nft -f /tmp/fw.nft && nft list table inet fw4 > /tmp/fw.live; }
st() { commshub status | jsonfilter -e "$1"; }

commshub on >/dev/null
firewall
N=/etc/commshub/nft/sets.nft
check "grep -q \"chain commshub_caps\" /tmp/fw.live && grep -q \"hook forward priority filter - 1\" /tmp/fw.live" "the caps chain runs just before fw4'"'"'s forward chain (it sees both directions)"
check "grep -q \"limit rate over 32 kbytes/second burst 64 kbytes\" \$N && grep -q \"limit rate over 16 kbytes/second burst 32 kbytes\" \$N" "default caps: 256 kbit/s down, 128 up per device"
check "grep -q \"limit rate over 8 kbytes/second\" \$N && grep -q \"limit rate over 4 kbytes/second\" \$N" "strict caps: 64 and 32 kbit/s"
check "grep -q \"ip daddr 192.168.20.0/24 counter name commshub_down\" \$N && grep -q \"ip saddr 192.168.20.0/24 counter name commshub_up\" \$N" "only the open network'"'"'s traffic is counted"
check "uci -q get dhcp.commshub.dhcp_option | grep -q \"43,ANDROID_METERED\"" "Android is told the network is metered"
# An upgrade that changes only the hub'"'"'s firewall file and adds a section
# elsewhere (here: the metered hint) must still reload the firewall.
uci del dhcp.commshub.dhcp_option; uci commit dhcp
sed -i "s/limit rate over 32 kbytes/limit rate over 31 kbytes/" /etc/commshub/nft/sets.nft
commshub apply >/dev/null 2>&1
check "grep -qx firewall /var/run/commshub/reloads && grep -qx dnsmasq /var/run/commshub/reloads && ! grep -qx wifi /var/run/commshub/reloads" "a rebuild that changes the hub'"'"'s firewall file reloads the firewall (and DHCP), not Wi-Fi"
RADIO=$(for c in network wireless; do uci export $c; done | md5sum)
uci set commshub.main.cap_down_kbps=4096; uci set commshub.main.cap_up_kbps=4096
uci set commshub.main.strict_down_kbps=1024; uci set commshub.main.strict_up_kbps=1024; uci set commshub.main.social_kbps=2048; uci commit commshub
commshub apply >/dev/null 2>&1
check "grep -q \"limit rate over 512 kbytes/second burst 1024 kbytes\" \$N && grep -q \"limit rate over 128 kbytes/second\" \$N && grep -q \"limit rate over 256 kbytes/second\" \$N" "changed caps are written (social 2048 kbit/s for part B)"
check "[ \"\$(for c in network wireless; do uci export \$c; done | md5sum)\" = \"\$RADIO\" ]" "changing the caps does not touch Wi-Fi"
cat $N > /out/caps-4096.nft
uci set commshub.main.social_kbps=96; uci set commshub.main.cap_down_kbps="1;reboot"; uci set commshub.main.budget_mb=-5; uci commit commshub; commshub apply >/dev/null 2>&1
check "grep -q \"limit rate over 32 kbytes/second burst 64\" \$N && [ \"\$(st @.usage.budget_mb)\" = 3000 ]" "settings that are not whole numbers in range fall back to the defaults"
uci set commshub.main.cap_down_kbps=256; uci set commshub.main.budget_mb=1000; uci commit commshub; commshub apply >/dev/null 2>&1
firewall

# The budget, with the counters stood in for: /tmp/down and /tmp/up hold
# what the firewall'"'"'s counters would read; /tmp/day the date.
tick() { ( set +u; COMMSHUB_LIB=1 . /usr/bin/commshub
	counter_bytes() { case $1 in commshub_down) cat /tmp/down ;; *) cat /tmp/up ;; esac; }
	dev_counters() { cat /tmp/devcnt 2>/dev/null; }
	date() { if [ "$1" = +%Y-%m-%d ]; then cat /tmp/day; else command date "$@"; fi; }
	load_config; usage_tick ); }
echo 2026-11-28 > /tmp/day; echo 0 > /tmp/down; echo 0 > /tmp/up; tick
echo 300000000 > /tmp/down; echo 100000000 > /tmp/up; tick
check "[ \"\$(st @.usage.down)\" = 300000000 ] && [ \"\$(st @.usage.up)\" = 100000000 ] && [ \"\$(st @.usage.percent)\" = 40 ]" "new bytes are added: 400 MB of 1,000 is 40%"
echo 50000000 > /tmp/down; echo 0 > /tmp/up; tick
check "[ \"\$(st @.usage.down)\" = 350000000 ]" "a firewall restart (counters back to 0) loses nothing"
check "[ \"\$(st @.usage.strict)\" = false ]" "under budget: normal caps"
echo 650000000 > /tmp/down; tick
check "[ \"\$(st @.usage.percent)\" -ge 100 ] && [ \"\$(st @.usage.strict)\" = true ] && nft list set inet fw4 commshub_strict | grep -q 192.168.20.0/24" "budget used up: strict caps (a set change, no reload)"
uci set commshub.main.mode=emergency; uci commit commshub; commshub page
check "grep -q \"shared data is used up\" /var/run/commshub/www/index.html" "the welcome page says connections are slow until midnight"
uci set commshub.main.mode=prepared; uci commit commshub
commshub budget lift >/dev/null
check "[ \"\$(st @.usage.strict)\" = false ] && [ \"\$(st @.usage.lifted)\" = true ]" "the operator can lift strict caps for today"
tick
check "[ \"\$(st @.usage.strict)\" = false ]" "lifted caps stay lifted for the day"
# A reboot: RAM is gone, the saved copy is not.
( set +u; COMMSHUB_LIB=1 . /usr/bin/commshub; usage_persist )
rm -f /var/run/commshub/usage
echo 0 > /tmp/down; tick
check "[ \"\$(st @.usage.down)\" = 950000000 ]" "after a reboot the day carries on from the saved copy"
# Midnight.
echo 2026-11-29 > /tmp/day; echo 1000 > /tmp/down; tick
check "[ \"\$(st @.usage.day)\" = 2026-11-29 ] && [ \"\$(st @.usage.down)\" = 1000 ] && [ \"\$(st @.usage.strict)\" = false ]" "at midnight the day starts again at 0, with normal caps"
check "grep -q \"^2026-11-28,950000000,100000000\$\" /etc/commshub/usage/history.csv && [ \"\$(st @.usage.history[0].day)\" = 2026-11-28 ]" "yesterday'"'"'s total is kept for tuning after a drill"
uci set commshub.main.budget_mb=0; uci commit commshub
echo 999999999999 > /tmp/down; tick
check "[ \"\$(st @.usage.strict)\" = false ] && [ \"\$(st @.usage.percent)\" = 0 ]" "budget 0: no strict caps, ever"

# The Devices tab: each device'"'"'s use today, with the per-address
# counters stood in for (/tmp/devcnt: "ip down up"), and the Wi-Fi
# driver'"'"'s station list (a stand-in wlanconfig, as on the GL-BE9300).
dev() { ( set +u; COMMSHUB_LIB=1 . /usr/bin/commshub
	dev_counters() { cat /tmp/devcnt 2>/dev/null; }
	date() { if [ "$1" = +%Y-%m-%d ]; then cat /tmp/day; else command date "$@"; fi; }
	do_devices ) > /tmp/devices.json; jsonfilter -i /tmp/devices.json -e "$1"; }
mkdir -p /tmp/fakebin
I2=$(uci -q get wireless.commshub2g.ifname); I5=$(uci -q get wireless.commshub5g.ifname)
{
	echo "#!/bin/sh"
	echo "echo \"ADDR               AID CHAN TXRATE RXRATE RSSI MINRSSI MAXRSSI IDLE  TXSEQ  RXSEQ  CAPS XCAPS ACAPS     ERP    STATE MAXRATE(DOT11) HTCAPS   VHTCAPS ASSOCTIME    IEs   MODE\""
	echo "case \"\$1\" in"
	echo "$I2) echo \"AA:BB:CC:00:00:50    2   40 263M    234M  -64     -67     -56    0      0   65535  EPsR   EQO NULL    0          b         433300            AWPS             gGR 00:03:06     RSN WME IEEE80211_MODE_11AXA\"; echo \" RSSI is combined over chains in dBm\" ;;"
	echo "$I5) echo \"aa:bb:cc:00:00:77    1   36 72M    6M  -77     -80     -70    0      0   65535  EPsR   EQO NULL    0          b         433300            AWPS  00:00:45     RSN\" ;;"
	echo "esac"
} > /tmp/fakebin/wlanconfig
chmod 755 /tmp/fakebin/wlanconfig
export PATH=/tmp/fakebin:$PATH COMMSHUB_LEASES=/tmp/leases
printf "1700000000 aa:bb:cc:00:00:50 192.168.20.50 pixel-7 01:aa\n1700000000 aa:bb:cc:00:00:60 192.168.20.60 laptop 01:bb\n" > /tmp/leases
echo "192.168.20.50 9999999999" > /var/run/commshub/authorized
printf "192.168.20.50 1000 200\n192.168.20.60 500 50\n" > /tmp/devcnt; tick
printf "192.168.20.50 3000 400\n192.168.20.60 500 50\n" > /tmp/devcnt; tick
printf "192.168.20.50 100 10\n" > /tmp/devcnt; tick
check "[ \"\$(dev @.devices[0].name)\" = pixel-7 ] && [ \"\$(dev @.devices[0].ip)\" = 192.168.20.50 ] && [ \"\$(dev @.devices[0].band)\" = 2g ] && [ \"\$(dev @.devices[0].signal)\" = -64 ] && [ \"\$(dev @.devices[0].rate)\" = 263 ] && [ \"\$(dev @.devices[0].seconds)\" = 186 ]" "devices: a station with its lease name, band, signal, link rate and time connected"
check "[ \"\$(dev @.devices[0].down)\" = 3100 ] && [ \"\$(dev @.devices[0].up)\" = 410 ] && [ \"\$(dev @.devices[0].down_total)\" = 100 ]" "devices: today'"'"'s use adds up across a firewall restart; the raw counter is sent for the speed now"
check "[ \"\$(dev @.devices[0].until)\" = 9999999999 ] && [ \"\$(dev @.devices[0].online)\" = true ]" "devices: until when its Connect lasts"
check "[ \"\$(dev @.devices[1].online)\" = true ] && [ -z \"\$(dev @.devices[1].ip)\" ] && [ \"\$(dev @.devices[1].band)\" = 5g ] && [ \"\$(dev @.devices[1].seconds)\" = 45 ] && [ \"\$(dev @.devices[1].signal)\" = -77 ]" "devices: a station without an address yet is listed (columns shifted by an empty one)"
check "[ \"\$(dev @.devices[2].online)\" = false ] && [ \"\$(dev @.devices[2].name)\" = laptop ] && [ \"\$(dev @.devices[2].down)\" = 500 ] && [ -z \"\$(dev @.devices[3])\" ]" "devices: one that left is still listed with today'"'"'s use, after those online"
check "dev @.on >/dev/null; ! grep -qi \"aa:bb\|mac\" /tmp/devices.json" "devices: no MAC addresses in the answer"
echo 2026-11-30 > /tmp/day
printf "192.168.20.50 3200 10\n" > /tmp/devcnt; tick
check "[ \"\$(dev @.devices[0].down)\" = 3100 ] && [ -z \"\$(dev @.devices[2])\" ]" "devices: at midnight each device starts again (only what is new counts), and those that left are dropped"
uci set commshub.main.budget_mb=0; uci commit commshub

commshub off >/dev/null
check "[ \"\$(commshub devices | jsonfilter -e @.on)\" = false ] && [ -z \"\$(commshub devices | jsonfilter -e @.devices[0])\" ]" "devices: the hub off, an empty list"
[ "$fail" = 0 ] && echo && echo "all checks passed"
[ "$fail" = 0 ] || { echo; echo "$fail check(s) failed"; exit 1; }
'

echo
echo "B. real traffic"
docker run --rm --privileged -v "$OUT:/out" debian:stable-slim sh -c '
set -u
fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=$((fail + 1)); }
apt_ok=""; for _t in 1 2 3 4 5; do apt-get update -qq >/dev/null 2>&1 && apt-get install -y -qq nftables iproute2 curl python3 >/dev/null 2>&1 && apt_ok=1 && break; sleep 10; done
[ -n "$apt_ok" ] || { echo "FAIL apt"; exit 1; }
# phone (192.168.20.50) -- router (192.168.20.1 | 10.9.0.1) -- server (10.9.0.2)
ip netns add phone; ip netns add server
ip link add vph type veth peer name eth0 netns phone
ip link add vsv type veth peer name eth0 netns server
ip addr add 192.168.20.1/24 dev vph; ip link set vph up
ip addr add 10.9.0.1/24 dev vsv; ip link set vsv up
ip -n phone addr add 192.168.20.50/24 dev eth0; ip -n phone link set eth0 up; ip -n phone link set lo up; ip -n phone route add default via 192.168.20.1
ip -n server addr add 10.9.0.2/24 dev eth0; ip -n server link set eth0 up; ip -n server link set lo up; ip -n server route add default via 10.9.0.1
echo 1 > /proc/sys/net/ipv4/ip_forward
# Big enough that the burst allowance (two seconds of the rate) does not
# hide the steady rate.
mkdir -p /srv; head -c 8000000 /dev/urandom > /srv/8mb; head -c 1500000 /dev/urandom > /srv/1500k
ip netns exec server python3 -m http.server 80 --directory /srv >/dev/null 2>&1 &
sleep 1
speed() { ip netns exec phone curl -s -o /dev/null -w "%{speed_download}" "http://10.9.0.2/$1" | cut -d. -f1; }
base=$(speed 8mb)
echo "     (no caps: $((base / 1000)) KB/s)"
# The rules exactly as the backend wrote them (cap 4096 kbit/s = 512 KB/s, strict 1024 = 128 KB/s).
printf "table inet fw4 {\n%s\n}\n" "$(cat /out/caps-4096.nft)" > /tmp/caps.nft
nft -f /tmp/caps.nft || { echo "FAIL the rules do not load"; exit 1; }
capped=$(speed 8mb)
echo "     (cap 512 KB/s: $((capped / 1000)) KB/s)"
if [ "$capped" -le 720000 ] && [ "$capped" -ge 300000 ] && [ "$base" -gt $((capped * 2)) ]; then ok "a download is held to the cap"; else bad "a download is held to the cap ($capped B/s; uncapped $base)"; fi
down=$(nft list counter inet fw4 commshub_down | sed -n "s/.*bytes \([0-9]*\).*/\1/p")
if [ "$down" -ge 8000000 ] && [ "$down" -le 8800000 ]; then ok "the counter counts what the phone downloaded, not what the cap dropped (about 8 MB: $down bytes)"; else bad "the counter counts what the phone downloaded ($down bytes)"; fi
if nft list set inet fw4 commshub_use_dl | grep -q "192.168.20.50 counter packets [0-9]* bytes [0-9]"; then ok "each device is counted"; else bad "each device is counted"; fi
nft add element inet fw4 commshub_strict "{ 192.168.20.0/24 }"
strict=$(speed 1500k)
echo "     (strict 128 KB/s: $((strict / 1000)) KB/s)"
if [ "$strict" -le 190000 ] && [ "$strict" -ge 60000 ]; then ok "strict caps hold it to the lower rate"; else bad "strict caps hold it to the lower rate ($strict B/s)"; fi
nft flush set inet fw4 commshub_strict
again=$(speed 8mb)
if [ "$again" -gt $((strict * 2)) ]; then ok "lifting strict caps restores the normal cap at once"; else bad "lifting strict caps restores the normal cap ($again B/s)"; fi
# Social media: the server stands for a social site (its address in
# commshub_social, as the hub'"'"'s DNS would put it).
nft add element inet fw4 commshub_social "{ 10.9.0.2 }"
t0=$(date +%s); code=$(ip netns exec phone curl -s -o /dev/null -m 10 -w "%{http_code}" http://10.9.0.2/1500k); t1=$(date +%s)
if [ "$code" = 000 ] && [ $((t1 - t0)) -le 3 ]; then ok "social media is refused at once while no window is open"; else bad "social media is refused at once while no window is open (code $code, $((t1 - t0)) s)"; fi
nft add element inet fw4 commshub_social_open "{ 192.168.20.0/24 }"
social=$(speed 8mb)
echo "     (social 256 KB/s: $((social / 1000)) KB/s)"
if [ "$social" -le 360000 ] && [ "$social" -ge 120000 ]; then ok "with a window open, social media is held to its tighter cap"; else bad "with a window open, social media is held to its tighter cap ($social B/s)"; fi
nft flush set inet fw4 commshub_social_open
code=$(ip netns exec phone curl -s -o /dev/null -m 10 -w "%{http_code}" http://10.9.0.2/1500k)
if [ "$code" = 000 ]; then ok "closing the window refuses social media again"; else bad "closing the window refuses social media again ($code)"; fi
[ "$fail" = 0 ] && echo && echo "all checks passed"
[ "$fail" = 0 ] || { echo; echo "$fail check(s) failed"; exit 1; }
'
