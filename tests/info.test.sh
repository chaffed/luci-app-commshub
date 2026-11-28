#!/bin/sh
# The news page: the real backend on OpenWrt 23.05 (a container made to
# look like a GL-BE9300) against tests/fixtures/feeds.py, a stand-in for
# the National Weather Service API and the public ArcGIS feeds behind
# Oregon OEM's Public RAPTOR map, run on this machine. Checks what is asked
# for (only the fields shown; who the hub is), what the page shows (escaped
# text, each section's time, an old copy marked as such), the schedule
# (nothing before the clock is set; no tight retries) and the bulletins.
# Needs Docker and python3.
#
# Run: sh tests/info.test.sh
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/.test-out/info"
PORT=18584
rm -rf "$OUT"
mkdir -p "$OUT"
: > "$OUT/requests.log"
python3 "$ROOT/tests/fixtures/feeds.py" "$PORT" "$OUT/requests.log" &
FEEDS=$!
# shellcheck disable=SC2154 # rc is set inside the trap
trap 'rc=$?; kill $FEEDS 2>/dev/null; wait $FEEDS 2>/dev/null || true; exit $rc' EXIT

docker run --rm --platform linux/amd64 --add-host host.docker.internal:host-gateway \
	-v "$ROOT/luci-app-commshub:/pkg:ro" -v "$ROOT/tests:/tests:ro" -v "$OUT:/out" \
	-e H="http://host.docker.internal:$PORT" openwrt/rootfs:x86-64-23.05.6 sh -c '
set -u
fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=$((fail + 1)); }
check() { if eval "$1" >/dev/null 2>&1; then ok "$2"; else bad "$2"; fi; }
mkdir -p /var/lock /var/run /var/state
. /tests/openwrt/retry.sh; retry opkg update >/dev/null 2>&1; retry opkg install curl >/dev/null 2>&1
cp -R /pkg/root/. /
chmod 755 /usr/bin/commshub
sh /tests/fixtures/gl-router.sh /tmp/ecm
touch /var/state/dnsmasqsec
export COMMSHUB_ECM_DIR=/tmp/ecm COMMSHUB_NO_RELOAD=1 COMMSHUB_FOREGROUND=1 COMMSHUB_NWS_BASE=$H COMMSHUB_RAPTOR_BASE=$H
st() { commshub status | jsonfilter -e "$1"; }
I=/var/run/commshub/www/info.html
W=/var/run/commshub/www/index.html
LOG=/out/requests.log
reqs() { grep -c . $LOG; }

commshub on >/dev/null
check "[ ! -s \$I ] || ! grep -q \"Weather alerts\" \$I" "nothing set: the news page has no weather or incident sections"
check "! grep -q \"info.html\" \$W" "nothing set: the welcome page does not link to an empty news page"

uci set commshub.main.nws_zone=ORC039
uci set commshub.main.nws_grid=PQR/85,39
uci set commshub.main.info_contact=hub@example.org
uci set commshub.main.incidents_box=-124.25,43.40,-121.75,44.30
uci commit commshub

# Before the router'"'"'s clock is set, nothing is fetched.
rm -f /var/state/dnsmasqsec; echo "120.5 100.0" > /tmp/uptime
N=$(reqs); COMMSHUB_UPTIME_FILE=/tmp/uptime commshub info refresh >/dev/null
check "[ \$(reqs) = \$N ]" "nothing is fetched before the router'"'"'s clock is set"
touch /var/state/dnsmasqsec

commshub info refresh >/dev/null
check "[ \"\$(st @.info.sources[0].problem)\" = \"\" ] && [ \"\$(st @.info.sources[0].items)\" = 2 ] && [ \"\$(st @.info.sources[1].items)\" = 2 ] && [ \"\$(st @.info.sources[2].items)\" = 4 ]" "alerts, forecast and incidents are fetched (2, 2 and 4 items)"
check "grep -q \"^/alerts/active?zone=ORC039 \" \$LOG && grep -q \"^/gridpoints/PQR/85,39/forecast\" \$LOG" "the weather service is asked for the county'"'"'s alerts and the grid'"'"'s forecast"
check "! grep -v \"UA=luci-app-commshub/[0-9.]* (github.com/chaffed/luci-app-commshub; hub@example.org)\" \$LOG | grep -q ." "every request says who the hub is, with the operator'"'"'s contact"
check "grep -q \"^/evacuation/query\" \$LOG && ! grep \"/query\" \$LOG | grep -qiE \"outFields=[^&]*(\\*|editor|_user|email|phone)\"" "the incident feeds are asked only for the fields shown (never editors'"'"' names, emails or phones)"
check "grep -q \"returnGeometry=false\" \$LOG && grep -q \"xmin.:-124.25\" \$LOG" "only the box, without shapes, is asked for"
check "! grep -rq \"editor@example.org\" /etc/commshub /var/run/commshub" "no editor'"'"'s email reaches the router"

check "grep -q \"<h2>Weather alerts</h2>\" \$I && grep -q \"Flood Warning\" \$I && grep -q \"&lt;script&gt;alert(1)&lt;/script&gt;\" \$I && ! grep -q \"<script>\" \$I" "alerts are shown, markup as text"
check "grep -q \"class=.box call.><strong>Extreme Wind Warning\" \$I" "an extreme alert stands out"
check "grep -q \"Move to higher ground. Do not drive through water / turn around.\" \$I" "line breaks and | in a feed are cleaned"
check "grep -q \"<strong>Tonight</strong>: Rain &lt;b&gt;likely&lt;/b&gt;, 41&#176;F\" \$I" "the forecast is shown, markup as text"
check "grep -q \"Oakridge (Lane)</strong>: Level 3 - GO NOW: Cedar Creek\" \$I && grep -q \"Lane Events Center\" \$I && grep -q \"Prescribed burn. 44 acres\" \$I && grep -q \"OR-569 BELTLINE: High-water\" \$I" "evacuations, shelters, fires (a prescribed burn said so) and roads are listed"
check "[ \$(grep -c \"OR-569 BELTLINE\" \$I) = 1 ] && grep -q \"|1795878950000\$\" /etc/commshub/info/incidents" "an incident a feed lists twice is shown once, with its newest time"
check "[ \$(grep -c \"Updated \" \$I) = 3 ] && grep -q \"refresh\" \$I && [ \$(wc -c < \$I) -lt 20000 ] && ! grep -qi \"<script\" \$I" "each section says when it was updated; the page refreshes itself, stays small and has no scripts"
check "grep -q \"http://192.168.20.1/info.html\" \$W" "the welcome page links to the news page"
cat $I > /out/info.html; commshub bulletin add "County" "Water at the fairgrounds until 6 PM. Bring containers." >/dev/null; cat $I > /out/info-bulletin.html; cat $W > /out/index.html
ID0=$(commshub status | jsonfilter -e "@.info.bulletins[0].id"); commshub bulletin remove "$ID0" >/dev/null

# The schedule: nothing more until it is due.
N=$(reqs)
( set +u; COMMSHUB_LIB=1 . /usr/bin/commshub; load_config; info_tick )
check "[ \$(reqs) = \$N ]" "nothing is fetched again before it is due"

# Sources unreachable: the last good copy stays, and the failure is said.
curl -fsS $H/_down >/dev/null
commshub info refresh >/dev/null
check "[ \"\$(st @.info.sources[0].problem)\" = unreachable ] && grep -q \"Flood Warning\" \$I" "a failed fetch keeps the last good copy and says why"
N=$(reqs)
( set +u; COMMSHUB_LIB=1 . /usr/bin/commshub; load_config; info_tick )
check "[ \$(reqs) = \$N ]" "after a failure it waits (no tight retries)"
curl -fsS $H/_up >/dev/null
read -r t o w < /etc/commshub/info/alerts.state; echo "$t $((o - 90000)) $w" > /etc/commshub/info/alerts.state
commshub page
check "grep -q \"may be out of date\" \$I" "a copy much older than the schedule is marked as possibly out of date"

echo "garbage \$((x)) <b>" > /etc/commshub/info/forecast.state
commshub page
check "grep -q \"<h2>Forecast</h2>\" \$I && ! grep -q garbage \$I" "a damaged state file does not break the page"

# Bulletins.
commshub bulletin add "County" "Water at the <b>fairgrounds</b> until 6 PM | bring containers" >/dev/null
check "grep -q \"County</small><br>Water at the &lt;b&gt;fairgrounds&lt;/b&gt; until 6 PM / bring containers\" \$I" "a bulletin is on the news page, as text"
check "grep -q \"Water at the &lt;b&gt;fairgrounds\" \$W" "the newest bulletin is on the welcome page too"
ID=$(st @.info.bulletins[0].id)
commshub bulletin add "" "Second notice" >/dev/null
check "[ \"\$(commshub status | jsonfilter -e \"@.info.bulletins[*].id\" | sort -u | wc -l)\" = 2 ]" "two bulletins in the same second get different ids"
check "[ \"\$(st @.info.bulletins[0].text)\" = \"Second notice\" ] && grep -q \"Second notice\" \$W" "newest first"
commshub bulletin remove "$ID" >/dev/null
check "! grep -q fairgrounds \$I && grep -q \"Second notice\" \$I" "a bulletin can be removed"
commshub bulletin remove "1;reboot" >/dev/null 2>&1 || true
commshub bulletin add "x" "" >/dev/null 2>&1 || true
check "[ \"\$(commshub status | jsonfilter -e \"@.info.bulletins[*].id\" | wc -l)\" = 1 ]" "an empty bulletin or a bad id changes nothing"

# Hostile settings are treated as not set.
uci set commshub.main.nws_zone="ORC039;reboot"; uci set commshub.main.info_contact="x@y.org) \$(id"; uci commit commshub
commshub page
check "! grep -q \"<h2>Weather alerts</h2>\" \$I && [ \"\$(st @.info.sources[0].configured)\" = false ]" "a malformed zone is treated as not set"
check "! commshub status | grep -q \"id)\"" "a malformed contact is never used"

commshub off >/dev/null
[ "$fail" = 0 ] && echo && echo "all checks passed"
[ "$fail" = 0 ] || { echo; echo "$fail check(s) failed"; exit 1; }
'
