#!/bin/sh
# Prepared and Emergency modes: the real backend, the real dnsmasq-full
# (the hub's own DNS server, run from the config the backend writes),
# nftables sets and fw4's ruleset with the hub's includes, on OpenWrt 23.05
# (a container made to look like a GL-BE9300). An upstream DNS stand-in
# answers every name with 1.2.3.4 (public-looking: dnsmasq's rebind
# protection rightly refuses private and documentation ranges). The hub's
# address is put on the loopback so its DNS server can listen.
# Needs Docker.
#
# Run: sh tests/emergency.test.sh
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)

docker run --rm --platform linux/amd64 --cap-add NET_ADMIN \
	-v "$ROOT/luci-app-commshub:/pkg:ro" -v "$ROOT/tests:/tests:ro" openwrt/rootfs:x86-64-23.05.6 sh -c '
set -u
fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=$((fail + 1)); }
check() { if eval "$1" >/dev/null 2>&1; then ok "$2"; else bad "$2"; fi; }
mkdir -p /var/lock /var/run
. /tests/openwrt/retry.sh
retry opkg update >/dev/null 2>&1
opkg remove dnsmasq >/dev/null 2>&1; retry opkg install dnsmasq-full bind-dig >/dev/null 2>&1 || { echo "FAIL could not install dnsmasq-full"; exit 1; }
cp -R /pkg/root/. /
chmod 755 /usr/bin/commshub
sh /tests/fixtures/gl-router.sh /tmp/ecm
ip addr add 192.168.20.1/32 dev lo
export COMMSHUB_ECM_DIR=/tmp/ecm COMMSHUB_NO_RELOAD=1 COMMSHUB_FOREGROUND=1 COMMSHUB_DNS_UPSTREAM=127.0.0.1#5300
st() { commshub status | jsonfilter -e "$1"; }
snap() { for c in network wireless dhcp firewall; do uci export $c; done | md5sum; }
radio() { for c in network wireless; do uci export $c; done | md5sum; }
q() { dig +short +time=2 +tries=1 -p 5354 @192.168.20.1 "$1" A; }
status() { dig +time=2 +tries=1 -p 5354 @192.168.20.1 "$1" A | sed -n "s/.*status: \([A-Z]*\).*/\1/p"; }
# The firewall as the router loads it (fw4 cannot reach netifd here).
firewall() { fw4 print 2>/dev/null > /tmp/fw.nft && nft -f /tmp/fw.nft && nft list table inet fw4 > /tmp/fw.live; }
# The hub'"'"'s DNS server as the service runs it.
dns() { [ -s /var/run/commshub-dns/dns.pid ] && kill "$(cat /var/run/commshub-dns/dns.pid)" 2>/dev/null; sleep 1; dnsmasq -C /var/run/commshub/dns.conf; sleep 1; }
dnsmasq --port=5300 --listen-address=127.0.0.1 --bind-interfaces --no-resolv --no-hosts --address=/#/1.2.3.4 --pid-file=/tmp/up.pid

BEFORE=$(snap)
commshub on >/dev/null
firewall; dns
check "[ \"\$(st @.mode)\" = prepared ] && [ \"\$(st @.dns)\" = true ]" "Prepared mode by default; the hub'"'"'s DNS server runs"
check "[ \"\$(uci -q get firewall.commshub_dnsredir.src_dport)\" = 53 ] && [ \"\$(uci -q get firewall.commshub_dnsredir.dest_port)\" = 5354 ] && grep -qE \"dport 53 .*redirect to :?5354\" /tmp/fw.nft" "every DNS query from the open network goes to the hub'"'"'s DNS server"
check "[ \"\$(status whatsapp.net)\" = NXDOMAIN ] && [ \"\$(status youtube.com)\" = NXDOMAIN ]" "Prepared: other names do not exist (fail fast)"
check "[ \"\$(q captive.apple.com)\" = 192.168.20.1 ] && [ \"\$(q connectivitycheck.gstatic.com)\" = 192.168.20.1 ] && [ \"\$(q hub.lan)\" = 192.168.20.1 ]" "Prepared: phones'"'"' check names and hub.lan lead to the hub"
check "! grep -q accept /etc/commshub/nft/forward.nft && nft list set inet fw4 commshub_allow" "Prepared: no way out; the sets exist"
RADIO=$(radio)

commshub emergency on >/dev/null
check "[ \"\$(st @.mode)\" = emergency ] && [ \"\$(radio)\" = \"\$RADIO\" ]" "Emergency on: network and Wi-Fi configs untouched (no Wi-Fi restart)"
firewall; dns
check "grep -q \"server=/whatsapp.net/127.0.0.1#5300\" /var/run/commshub/dns.conf && grep -q \"nftset=/whatsapp.net/4#inet#fw4#commshub_allow\" /var/run/commshub/dns.conf && grep -q imap.gmail.com /var/run/commshub/dns.conf" "Emergency: the core and mail tiers are allowed"
check "[ \"\$(q chat.whatsapp.net)\" = 1.2.3.4 ] && nft list set inet fw4 commshub_allow | grep -q 1.2.3.4" "an allowed name (and its subdomain) resolves, and its address joins the allowed set"
check "[ \"\$(status youtube.com)\" = NXDOMAIN ] && [ \"\$(status mask.icloud.com)\" = NXDOMAIN ] && [ \"\$(status use-application-dns.net)\" = NXDOMAIN ]" "everything else, Private Relay and the DoH canary do not exist"
check "grep -q \"ip saddr @commshub_authorized ip daddr @commshub_allow tcp dport\" /tmp/fw.live && grep -q \"Comms Hub: Wi-Fi calling (ESP)\" /tmp/fw.live && grep -q \"no private or local addresses\" /tmp/fw.live" "the firewall opens only allowed addresses, for connected devices, on the plan'"'"'s ports"
check "[ \"\$(grep -n \"private or local\" /tmp/fw.live | cut -d: -f1)\" -lt \"\$(grep -n \"allowed services (TCP)\" /tmp/fw.live | cut -d: -f1)\" ]" "private and local addresses are refused before anything is allowed"
q youtube.com >/dev/null; q youtube.com >/dev/null; q tiktok.com >/dev/null
commshub apply >/dev/null 2>&1
check "[ \"\$(st @.refused[0].name)\" = youtube.com ] && [ \"\$(st @.refused[0].count)\" -ge 2 ]" "refused names are counted for the Overview, most first"
check "! commshub status | grep -qE \"mask.icloud.com|use-application-dns.net\"" "names never resolved on purpose are not offered for allowing"

# Connect.
P=/var/run/commshub/www/index.html
check "grep -q \"action=\\\"/cgi-bin/connect\\\"\" \$P && grep -q \"texting, Wi-Fi calling and email\" \$P && [ -s /var/run/commshub/www/connected.html ]" "the welcome page has the Connect button"
check "grep -qF \"src=\\\"/art/evening.png\\\"\" \$P && ! grep -q \"day.png\" \$P" "Emergency mode: the evening picture"
out=$(REMOTE_ADDR=192.168.20.50 commshub cgi-connect)
check "echo \"\$out\" | grep -q \"You&#39;re connected\" && nft get element inet fw4 commshub_authorized \"{ 192.168.20.50 }\" && grep -q \"^192.168.20.50 \" /var/run/commshub/authorized" "Connect: the device is let through for 12 hours"
check "[ \"\$(st @.connected)\" = 1 ]" "status counts connected devices"
for ip in 192.168.8.50 "192.168.20.5;reboot" 192.168.20.1234 ""; do REMOTE_ADDR=$ip commshub cgi-connect >/tmp/c.out; done
check "[ \"\$(st @.connected)\" = 1 ] && grep -q \"Status: 302\" /tmp/c.out" "Connect from outside the hub'"'"'s range, or a bad address, does nothing"
portal() { REMOTE_ADDR=$1 HTTP_HOST=$2 REQUEST_URI=$3 commshub cgi-portal; }
check "portal 192.168.20.50 captive.apple.com /hotspot-detect.html | grep -q \"<BODY>Success</BODY>\"" "a connected iPhone is told it is online"
check "portal 192.168.20.50 connectivitycheck.gstatic.com /generate_204 | grep -q \"Status: 204\"" "a connected Android phone is told it is online"
check "portal 192.168.20.50 www.msftconnecttest.com /connecttest.txt | grep -q \"Microsoft Connect Test\"" "a connected Windows laptop is told it is online"
check "portal 192.168.20.51 captive.apple.com /hotspot-detect.html | grep -q \"Status: 302\" && ! portal 192.168.20.51 captive.apple.com /hotspot-detect.html | grep -q Success" "a device that has not tapped Connect is sent to the page"
firewall
check "nft get element inet fw4 commshub_authorized \"{ 192.168.20.50 }\"" "a firewall reload (fw4 flushes rules, not sets) keeps connected devices"
nft delete table inet fw4; firewall
check "! nft get element inet fw4 commshub_authorized \"{ 192.168.20.50 }\"" "(a firewall restart empties the sets)"
commshub apply >/dev/null 2>&1
check "nft get element inet fw4 commshub_authorized \"{ 192.168.20.50 }\"" "connected devices are put back after a firewall restart"

# Allowing a refused name.
commshub allow County.Example.GOV >/dev/null
check "[ \"\$(uci -q get commshub.main.allow_extra)\" = county.example.gov ] && grep -q \"server=/county.example.gov/\" /var/run/commshub/dns.conf" "allowing a refused name adds it (in lower case)"
commshub allow "x;reboot" >/dev/null 2>&1 || true
commshub allow "-bad.example" >/dev/null 2>&1 || true
check "[ \"\$(uci -q get commshub.main.allow_extra)\" = county.example.gov ]" "names with shell characters or a leading hyphen are refused"
uci set commshub.main.allow_extra="ok.example.org \$(id) <b>"; uci commit commshub; commshub apply >/dev/null 2>&1
check "grep -q \"server=/ok.example.org/\" /var/run/commshub/dns.conf && ! grep -qE \"server=/(id|b)/|<b>\" /var/run/commshub/dns.conf" "a hand-edited list keeps only real names"
uci set commshub.main.tier_mail=0; uci commit commshub; commshub apply >/dev/null 2>&1
check "! grep -q imap.gmail.com /var/run/commshub/dns.conf && grep -q whatsapp.net /var/run/commshub/dns.conf" "the mail tier can be turned off; the core stays"

commshub emergency off >/dev/null
firewall
check "[ \"\$(st @.mode)\" = prepared ] && ! grep -q accept /etc/commshub/nft/forward.nft && ! grep -q server= /var/run/commshub/dns.conf" "Emergency off: no way out, only the hub'"'"'s names"
check "[ ! -e /var/run/commshub/authorized ] && [ \"\$(st @.connected)\" = 0 ] && [ \"\$(radio)\" = \"\$RADIO\" ]" "Emergency off: connections end; Wi-Fi untouched"
check "grep -q \"no internet on it today\" \$P" "the page is back to Prepared"

# Without dnsmasq-full (no nftset), Emergency mode is refused.
mkdir -p /tmp/fakebin; printf "#!/bin/sh\necho \"Dnsmasq version 2.90\"; echo \"Compile time options: IPv6 no-nftset\"\n" > /tmp/fakebin/dnsmasq; chmod 755 /tmp/fakebin/dnsmasq
PATH=/tmp/fakebin:$PATH commshub emergency on >/dev/null
check "[ \"\$(PATH=/tmp/fakebin:\$PATH st @.problem)\" = no_nftset ] && ! grep -q accept /etc/commshub/nft/forward.nft" "without nftset support it stays in Prepared mode and says why"
commshub emergency off >/dev/null

commshub off >/dev/null
check "[ \"\$(snap)\" = \"\$BEFORE\" ] && [ ! -e /etc/commshub/nft/forward.nft ] && [ ! -e /var/run/commshub/dns.conf ]" "hub off: configs back byte for byte, the firewall files gone"

[ "$fail" = 0 ] && echo && echo "all checks passed"
[ "$fail" = 0 ] || { echo; echo "$fail check(s) failed"; exit 1; }
'
