#!/bin/sh
# Social-media windows: the real backend and the real dnsmasq-full (the
# hub's DNS server, as the service runs it) on OpenWrt 23.05 (a container
# made to look like a GL-BE9300), with an upstream DNS stand-in answering
# every name with 1.2.3.4. Opening only in Emergency mode and under half
# the day's budget; what the DNS resolves while open and closed; the
# firewall's open/closed set; the banners; closing by time, by budget and
# with Emergency mode; Wi-Fi never touched. (The traffic itself, refused
# and capped, is checked in tests/caps.test.sh part B.) Needs Docker.
#
# Run: sh tests/social.test.sh
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)

docker run --rm --platform linux/amd64 --cap-add NET_ADMIN \
	-v "$ROOT/luci-app-commshub:/pkg:ro" -v "$ROOT/tests:/tests:ro" openwrt/rootfs:x86-64-23.05.6 sh -c '
set -u
fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=$((fail + 1)); }
check() { if eval "$1" >/dev/null 2>&1; then ok "$2"; else bad "$2"; fi; }
mkdir -p /var/lock /var/run /var/state
. /tests/openwrt/retry.sh
retry opkg update >/dev/null 2>&1
opkg remove dnsmasq >/dev/null 2>&1; retry opkg install dnsmasq-full bind-dig >/dev/null 2>&1 || { echo "FAIL could not install dnsmasq-full"; exit 1; }
cp -R /pkg/root/. /
chmod 755 /usr/bin/commshub
sh /tests/fixtures/gl-router.sh /tmp/ecm
ip addr add 192.168.20.1/32 dev lo
export COMMSHUB_ECM_DIR=/tmp/ecm COMMSHUB_NO_RELOAD=1 COMMSHUB_FOREGROUND=1 COMMSHUB_DNS_UPSTREAM=127.0.0.1#5300
st() { commshub status | jsonfilter -e "$1"; }
radio() { for c in network wireless; do uci export $c; done | md5sum; }
q() { dig +short +time=2 +tries=1 -p 5354 @192.168.20.1 "$1" A; }
status() { dig +time=2 +tries=1 -p 5354 @192.168.20.1 "$1" A | sed -n "s/.*status: \([A-Z]*\).*/\1/p"; }
firewall() { fw4 print 2>/dev/null > /tmp/fw.nft && nft -f /tmp/fw.nft; }
dns() { [ -s /var/run/commshub-dns/dns.pid ] && kill "$(cat /var/run/commshub-dns/dns.pid)" 2>/dev/null; sleep 1; dnsmasq -C /var/run/commshub/dns.conf; sleep 1; }
dnsmasq --port=5300 --listen-address=127.0.0.1 --bind-interfaces --no-resolv --no-hosts --address=/#/1.2.3.4 --pid-file=/tmp/up.pid
W=/var/run/commshub/www/index.html
I=/var/run/commshub/www/info.html

commshub on >/dev/null
firewall; dns
RADIO=$(radio)
out=$(commshub social open 2>/dev/null || true)
check "echo \"\$out\" | grep -q not_emergency && [ \"\$(st @.social.open)\" = false ]" "Prepared mode: a social window cannot open"

commshub emergency on >/dev/null
firewall; dns
check "[ \"\$(status facebook.com)\" = NXDOMAIN ]" "Emergency mode, window closed: social media does not resolve"
commshub social open 10 >/dev/null
dns
check "[ \"\$(st @.social.open)\" = true ] && [ \$((\$(st @.social.until) - \$(date +%s))) -ge 590 ] && [ \$((\$(st @.social.until) - \$(date +%s))) -le 600 ]" "a window opens for the minutes asked for"
check "nft list set inet fw4 commshub_social_open | grep -q 192.168.20.0/24" "the firewall is told it is open (a set change, no reload)"
check "[ \"\$(q www.facebook.com)\" = 1.2.3.4 ] && nft list set inet fw4 commshub_social | grep -q 1.2.3.4" "open: social media resolves, into the social set (tighter cap)"
check "[ \"\$(status video.twimg.com)\" = NXDOMAIN ] && [ \"\$(q pbs.twimg.com)\" = 1.2.3.4 ]" "open: X'"'"'s video host stays blocked, its pictures do not"
check "! nft list set inet fw4 commshub_allow | grep -q 1.2.3.4 || [ \"\$(q whatsapp.net)\" = 1.2.3.4 ]" "(social addresses do not join the everyday allowlist)"
check "grep -q \"Facebook, Messenger and X are open until\" \$W && grep -q \"Facebook, Messenger and X are open until\" \$I" "the welcome and news pages say it is open, and until when"
check "grep -q \"social media (when open)\" /etc/commshub/nft/forward.nft && grep -q \"social media closed\" /etc/commshub/nft/sets.nft" "connected devices may reach it on web ports; the caps chain refuses it when closed"
check "[ \"\$(radio)\" = \"\$RADIO\" ]" "opening it does not touch Wi-Fi"
commshub social close >/dev/null
dns
check "[ \"\$(st @.social.open)\" = false ] && ! nft list set inet fw4 commshub_social_open | grep -q elements && [ \"\$(status m.facebook.com)\" = NXDOMAIN ] && ! grep -q \"are open until\" \$W" "closed by the operator: DNS, firewall and pages follow at once"

# Closing by itself when the time is up.
commshub social open 5 >/dev/null
echo $(( $(date +%s) - 1 )) > /var/run/commshub/social-until
commshub apply >/dev/null 2>&1
check "[ \"\$(st @.social.open)\" = false ] && [ ! -e /var/run/commshub/social-until ] && ! nft list set inet fw4 commshub_social_open | grep -q elements && ! grep -q facebook.com /var/run/commshub/dns.conf && ! grep -q \"are open until\" \$W" "a window closes by itself when its time is up"

# Half the budget: no window, and an open one closes.
commshub social open >/dev/null
check "[ \"\$(st @.social.open)\" = true ]" "a window opens with the default length"
printf "%s 1600000000 0 0 0\n" "$(date +%Y-%m-%d)" > /var/run/commshub/usage
commshub apply >/dev/null 2>&1
check "[ \"\$(st @.social.open)\" = false ] && [ \"\$(st @.social.why_not)\" = budget ]" "at half the day'"'"'s budget an open window closes, and the reason is given"
out=$(commshub social open 2>/dev/null || true)
check "echo \"\$out\" | grep -q budget && [ \"\$(st @.social.open)\" = false ]" "and no new window opens"
rm -f /var/run/commshub/usage

# Leaving Emergency mode ends it.
commshub social open >/dev/null
commshub emergency off >/dev/null
check "[ \"\$(st @.social.open)\" = false ] && ! nft list set inet fw4 commshub_social_open | grep -q elements" "leaving Emergency mode closes the window"
check "[ \"\$(radio)\" = \"\$RADIO\" ]" "Wi-Fi was never touched"

# Bad input.
commshub emergency on >/dev/null
commshub social open "5;reboot" >/dev/null 2>&1 || true
check "[ \"\$(st @.social.minutes)\" = 30 ] && [ \$((\$(st @.social.until) - \$(date +%s))) -le 1800 ]" "a bad length falls back to the setting"
commshub social close >/dev/null; commshub emergency off >/dev/null

commshub off >/dev/null
[ "$fail" = 0 ] && echo && echo "all checks passed"
[ "$fail" = 0 ] || { echo; echo "$fail check(s) failed"; exit 1; }
'
