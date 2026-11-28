#!/bin/sh
# The real backend on OpenWrt 23.05 (a container) made to look like a
# GL-BE9300 (tests/fixtures/gl-router.sh): switching the hub on builds the
# open network, its DHCP and firewall zone and pauses acceleration;
# switching off (or removing the package) puts every config back byte for
# byte. Also: hostile settings, an address range already in use, no radio,
# and someone else's unsaved changes left alone. Needs Docker.
#
# Run: sh tests/backend.test.sh
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)

docker run --rm --platform linux/amd64 --cap-add NET_ADMIN \
	-v "$ROOT/luci-app-commshub:/pkg:ro" -v "$ROOT/tests:/tests:ro" openwrt/rootfs:x86-64-23.05.6 sh -c '
set -u
fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=$((fail + 1)); }
check() { if eval "$1" >/dev/null 2>&1; then ok "$2"; else bad "$2"; fi; }

mkdir -p /var/lock /var/run /tmp
cp -R /pkg/root/. /
chmod 755 /usr/bin/commshub
sh /tests/fixtures/gl-router.sh /tmp/ecm
export COMMSHUB_ECM_DIR=/tmp/ecm COMMSHUB_NO_RELOAD=1 COMMSHUB_FOREGROUND=1 COMMSHUB_LEASES=/tmp/leases
st() { commshub status | jsonfilter -e "$1"; }
fwd_from_zone() {
	for s in $(uci -q show firewall | sed -n "s/^\(firewall\.[^.=]*\)=forwarding\$/\1/p"); do
		[ "$(uci -q get "$s.src")" = commshub ] && return 0
	done
	return 1
}
snap() { for c in network wireless dhcp firewall; do uci export $c; done | md5sum; }

BEFORE=$(snap)
check "[ \"\$(st @.on)\" = false ] && [ \"\$(st @.enabled)\" = false ]" "installed: the hub is off"
commshub apply >/dev/null 2>&1
check "[ \"\$(snap)\" = \"$BEFORE\" ]" "off: applying changes nothing on the router"

# Someone has an unsaved change staged in LuCI or the GL panel.
uci set network.lan.hostname=staged-by-someone-else

commshub on >/dev/null
check "[ \"\$(st @.on)\" = true ]" "on: the hub says it is on"
check "[ \"\$(uci -q get network.commshub.ipaddr)\" = 192.168.20.1 ] && [ \"\$(uci -q get network.commshub.device)\" = br-commshub ] && [ \"\$(uci -q get network.commshub_br.type)\" = bridge ]" "on: the open network is 192.168.20.1 on its own bridge"
check "[ -z \"\$(uci -q get network.commshub.ip6assign)\" ] && [ \"\$(uci -q get dhcp.commshub.dhcpv6)\" = disabled ] && [ \"\$(uci -q get dhcp.commshub.ra)\" = disabled ]" "on: IPv4 only (no IPv6 addresses handed out)"
check "[ \"\$(uci -q get dhcp.commshub.leasetime)\" = 2h ] && [ \"\$(uci -q get dhcp.commshub.interface)\" = commshub ]" "on: DHCP with 2-hour leases"
for b in 2g 5g; do
	check "[ \"\$(uci -q get wireless.commshub$b.ssid)\" = \"Hey Neighbor\" ] && [ \"\$(uci -q get wireless.commshub$b.encryption)\" = none ] && [ \"\$(uci -q get wireless.commshub$b.isolate)\" = 1 ] && [ \"\$(uci -q get wireless.commshub$b.network)\" = commshub ]" "on: \"Hey Neighbor\" on $b, open, devices kept apart"
	check "[ -z \"\$(uci -q get wireless.commshub$b.key)\" ]" "on: no key on the $b network"
done
check "[ \"\$(uci -q get wireless.commshub2g.device)\" = wifi0 ] && [ \"\$(uci -q get wireless.commshub5g.device)\" = wifi1 ]" "on: each band on its own radio"
check "[ \"\$(uci -q get wireless.commshub2g.ifname)\" = wlan08 ] && [ \"\$(uci -q get wireless.commshub5g.ifname)\" = wlan18 ]" "on: GL-style interface names nobody else uses"
check "! uci -q get wireless.commshub6g" "on: nothing on 6 GHz (it cannot be open)"
check "[ \"\$(uci -q get firewall.commshub.input)\" = REJECT ] && [ \"\$(uci -q get firewall.commshub.forward)\" = REJECT ]" "on: the zone rejects by default"
check "! fwd_from_zone" "on: no forwarding out of the zone (no internet, no household LAN)"
check "[ \"\$(uci -q get firewall.commshub_dns.dest_port)\" = \"53 5354\" ] && [ \"\$(uci -q get firewall.commshub_dhcp.dest_port)\" = 67-68 ]" "on: only DHCP and DNS (the household'"'"'s and the hub'"'"'s own) reach the router"
if fw4 print >/tmp/fw4.nft 2>/tmp/fw4.err; then
	# Which devices are in the zone comes from netifd, which does not run here.
	check "grep -q \"chain input_commshub\" /tmp/fw4.nft && grep -q \"chain forward_commshub\" /tmp/fw4.nft && grep -q Comms-Hub-DNS /tmp/fw4.nft && grep -q Comms-Hub-DHCP /tmp/fw4.nft" "on: fw4 builds the zone and its DHCP and DNS rules"
	if nft -c -f /tmp/fw4.nft 2>/tmp/nft.err; then ok "on: nftables accepts the whole ruleset"; else bad "on: nftables accepts the whole ruleset ($(head -3 /tmp/nft.err))"; fi
else
	bad "on: fw4 builds the ruleset ($(head -3 /tmp/fw4.err))"
fi
check "[ \"\$(uci -q get firewall.commshub_portal.target)\" = DNAT ] && [ \"\$(uci -q get firewall.commshub_portal.src_dport)\" = 80 ] && [ \"\$(uci -q get firewall.commshub_portal.dest_port)\" = 8480 ] && [ \"\$(uci -q get firewall.commshub_web.dest_port)\" = 8480 ]" "on: plain web requests from the zone go to the welcome page"
check "grep -q \"Comms-Hub-Welcome-Redirect\" /tmp/fw4.nft && grep -qE \"redirect to :?8480\" /tmp/fw4.nft" "on: fw4 turns that into a redirect to port 8480"
check "! uci show firewall | grep \"^firewall\.commshub\" | grep -q \"dest_port=.443.\"" "on: HTTPS is not redirected (refused, so phones keep cellular data)"
check "[ \"\$(uci -q get dhcp.commshub_name.name)\" = hub.lan ] && [ \"\$(uci -q get dhcp.commshub_name.ip)\" = 192.168.20.1 ]" "on: hub.lan points at the hub"
check "[ \"\$(cat /tmp/ecm/gl_front_end_ipv4_stop)\" = 1 ] && [ \"\$(cat /tmp/ecm/gl_front_end_ipv6_stop)\" = 1 ] && [ \"\$(cat /tmp/ecm/ecm_db/defunct_all)\" = 1 ]" "on: acceleration paused and its existing flows dropped"
check "[ \"\$(st @.accel_paused)\" = true ]" "on: status says acceleration is paused"
check "[ -z \"\$(sed -n \"/^config interface .lan.\$/,/^\$/p\" /etc/config/network | grep hostname)\" ] && [ \"\$(uci -q get network.lan.hostname)\" = staged-by-someone-else ]" "on: someone else'"'"'s unsaved change is neither saved nor lost"
check "grep -q \"^on=1\$\" /etc/commshub/applied && grep -q \"^ecm4=0\$\" /etc/commshub/applied" "on: what was changed is written down"

AT=$(st @.since); SNAP_ON=$(snap)
commshub apply >/dev/null 2>&1
check "[ \"\$(snap)\" = \"$SNAP_ON\" ] && [ \"\$(st @.since)\" = \"$AT\" ]" "on: applying again changes nothing"
echo 0 > /tmp/ecm/gl_front_end_ipv4_stop
commshub apply >/dev/null 2>&1
check "[ \"\$(cat /tmp/ecm/gl_front_end_ipv4_stop)\" = 1 ]" "on: acceleration is paused again if something resumed it (a reboot)"
uci delete wireless.commshub5g; uci commit wireless
commshub apply >/dev/null 2>&1
check "[ \"\$(uci -q get wireless.commshub5g.ssid)\" = \"Hey Neighbor\" ]" "on: a hub section removed by another program comes back"

echo "1700000000 aa:bb:cc:00:00:01 192.168.20.23 phone 01:aa" > /tmp/leases
echo "1700000000 aa:bb:cc:00:00:02 192.168.8.140 laptop 01:bb" >> /tmp/leases
check "[ \"\$(st @.leases)\" = 1 ]" "status: counts only the open network'"'"'s devices"

# The welcome page.
P=/var/run/commshub/www/index.html
check "[ -s \$P ] && grep -q \"<h1>Hey Neighbor</h1>\" \$P && grep -q \"no internet on it today\" \$P" "page: written while the hub is on, in Prepared-mode words"
check "grep -qF \"Join &#8220;Hey Neighbor&#8221;\" \$P" "page: names the network as set"
check "! grep -qi \"<script\" \$P && [ \$(wc -c < \$P) -lt 20000 ]" "page: no scripts, under 20 KB"
check "grep -qF \"<img class=\\\"hero\\\" src=\\\"/art/day.png\\\" alt=\\\"\\\"\" \$P && ! grep -q \"evening.png\" \$P && grep -qF \"src=\\\"/art/connect.png\\\"\" \$P" "page: the day picture in Prepared mode, and the Connect icon"
check "[ \$(grep -o \"<img [^>]*>\" \$P | grep -vc \"src=\\\"/art/[a-z]*.png\\\" alt=\\\"\\\" width\") = 0 ]" "page: every picture is one of the hub'"'"'s own, decorative, with its size"
A=/var/run/commshub/www/art
check "[ \$(ls -l \$A/day.png \$A/evening.png \$A/news.png \$A/library.png \$A/connect.png | grep -c \"^-rw-r--r--\") = 5 ] && [ \$(cat \$A/*.png | wc -c) -lt 80000 ]" "page: the pictures are next to it, readable by the page server, under 80 KB in all"
uci set commshub.main.welcome_operator="the Garcias <script>alert(1)</script> & \"co\""
uci set commshub.main.welcome_note="Knock at the <b>blue</b> door; it'"'"'s open \$(id)"
uci commit commshub
commshub apply >/dev/null 2>&1
check "grep -qF \"run by the Garcias &lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;co&quot;\" \$P && ! grep -q \"<script>\" \$P" "page: the operator line is shown as text, markup and all"
check "grep -qF \"Knock at the &lt;b&gt;blue&lt;/b&gt; door; it&#39;s open \\\$(id)\" \$P" "page: the note is shown as text, quotes and \$() included"
touch /tmp/mark; sleep 1; commshub page
check "[ -z \"\$(find \$P -newer /tmp/mark)\" ]" "page: not rewritten when nothing changed"
uci set commshub.main.welcome_operator=""; uci set commshub.main.welcome_note=""; uci commit commshub; commshub apply >/dev/null 2>&1
check "grep -q \"preparedness hub.</p>\" \$P && ! grep -q \"class=.box.>\$\" \$P" "page: empty lines are left out"

# Only what changed is restarted.
COMMSHUB_LIB=1 . /usr/bin/commshub
BEFORE_SUMS=$(config_sums)
uci set firewall.commshub_web.name=Changed; uci commit firewall
check "changed firewall && ! changed wireless && ! changed network && ! changed dhcp" "a firewall-only change restarts only the firewall (no Wi-Fi restart)"
uci set firewall.commshub_web.name=Comms-Hub-Welcome-Page; uci commit firewall

# Hostile settings.
uci set commshub.main.ssid="Joe'"'"'s \"Wi-Fi\"; reboot \$(id) <b>x</b> and more past 32 bytes"; uci commit commshub
commshub apply >/dev/null 2>&1
want=$(printf "%s" "Joe'"'"'s \"Wi-Fi\"; reboot \$(id) <b>x</b> and more past 32 bytes" | cut -b1-32)
check "[ \"\$(uci -q get wireless.commshub2g.ssid)\" = \"\$want\" ]" "a network name with quotes, ; and \$() is stored as text, cut to 32 bytes"
check "commshub status | jsonfilter -e @.ssid >/dev/null" "status stays valid JSON with that name"
uci set commshub.main.ssid="Hey Neighbor"; uci commit commshub; commshub apply >/dev/null 2>&1

uci set commshub.main.ipaddr=192.168.8.1; uci commit commshub
commshub apply >/dev/null 2>&1 || true
check "[ \"\$(st @.problem)\" = ip_in_use:lan ] && [ \"\$(uci -q get network.commshub.ipaddr)\" = 192.168.20.1 ]" "a range the household LAN uses is refused; the hub keeps its old one"
uci set commshub.main.ipaddr="192.168.20.1;reboot"; uci commit commshub
commshub apply >/dev/null 2>&1 || true
check "[ \"\$(st @.problem)\" = bad_ipaddr ]" "an address with shell characters is refused"
uci set commshub.main.ipaddr=8.8.8.1; uci commit commshub
commshub apply >/dev/null 2>&1 || true
check "[ \"\$(st @.problem)\" = bad_ipaddr ]" "a public address is refused"
uci set commshub.main.ipaddr=192.168.20.1; uci commit commshub
commshub apply >/dev/null 2>&1
check "[ \"\$(st @.problem)\" = \"\" ]" "putting the setting back clears the problem"

uci set commshub.main.ipaddr=10.44.0.1; uci set commshub.main.radio_2g=0; uci commit commshub
commshub apply >/dev/null 2>&1
check "[ \"\$(uci -q get network.commshub.ipaddr)\" = 10.44.0.1 ] && ! uci -q get wireless.commshub2g && [ \"\$(uci -q get wireless.commshub5g.ssid)\" = \"Hey Neighbor\" ]" "changed settings are applied while on (new range, 5 GHz only)"
check "[ \"\$(st @.network)\" = 10.44.0.0/24 ] && [ \"\$(st @.radios[0])\" = 5g ]" "status shows the new range and band"

commshub off >/dev/null
check "[ \"\$(st @.on)\" = false ]" "off: the hub says it is off"
check "[ \"\$(cat /tmp/ecm/gl_front_end_ipv4_stop)\" = 0 ] && [ \"\$(cat /tmp/ecm/gl_front_end_ipv6_stop)\" = 0 ]" "off: acceleration is back as it was"
check "[ ! -e /etc/commshub/applied ]" "off: nothing left to undo"
check "[ \"\$(uci -q get network.lan.hostname)\" = staged-by-someone-else ]" "off: the other unsaved change is still staged"
uci revert network
check "[ \"\$(snap)\" = \"$BEFORE\" ]" "off: network, wireless, dhcp and firewall are byte for byte as before"

uci set commshub.main.radio_2g=0; uci set commshub.main.radio_5g=0; uci set commshub.main.ipaddr=192.168.20.1; uci commit commshub
commshub on >/dev/null || true
check "[ \"\$(st @.on)\" = false ] && [ \"\$(st @.problem)\" = no_radio ] && [ \"\$(snap)\" = \"$BEFORE\" ]" "no radio chosen: stays off, says why, changes nothing"
uci set commshub.main.radio_2g=1; uci set commshub.main.radio_5g=1; uci commit commshub

# Acceleration was already paused by someone else: it stays paused.
echo 1 > /tmp/ecm/gl_front_end_ipv4_stop
commshub on >/dev/null; commshub off >/dev/null
check "[ \"\$(cat /tmp/ecm/gl_front_end_ipv4_stop)\" = 1 ]" "acceleration someone else had paused stays paused"
echo 0 > /tmp/ecm/gl_front_end_ipv4_stop

commshub on >/dev/null
commshub revert >/dev/null 2>&1
check "[ \"\$(snap)\" = \"$BEFORE\" ] && [ \"\$(uci -q get commshub.main.enabled)\" = 0 ]" "revert (package removal): everything back, and the hub set to off"

# Not GL: no interface names, no acceleration switches.
sed -i "/option ifname/d" /etc/config/wireless
rm -rf /tmp/ecm
commshub on >/dev/null
check "[ \"\$(st @.on)\" = true ] && ! uci -q get wireless.commshub2g.ifname && [ \"\$(st @.accel_paused)\" = false ]" "plain OpenWrt: works without interface names or acceleration"
commshub off >/dev/null

[ "$fail" = 0 ] && echo && echo "all checks passed"
[ "$fail" = 0 ] || { echo; echo "$fail check(s) failed"; exit 1; }
'
