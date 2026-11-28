#!/bin/sh
# Make a plain OpenWrt 23.05 container look like a GL-BE9300 to Comms Hub:
# its three radios (2.4, 5 and 6 GHz) with GL's own interface names, a
# household LAN, guest and IoT networks, their DHCP and firewall sections,
# and the Qualcomm acceleration switches (in a folder; the real ones live
# in debugfs). Shapes copied from GL firmware 4.10.3; every name, key and
# address here is invented.
#   sh gl-router.sh [ECM_DIR]     (default /tmp/ecm)
set -e
ECM=${1:-/tmp/ecm}

cat > /etc/config/wireless <<'W'

config wifi-device 'wifi0'
	option type 'qcawificfg80211'
	option band '2g'
	option htmode 'HT40'
	option disabled '0'

config wifi-device 'wifi1'
	option type 'qcawificfg80211'
	option band '5g'
	option htmode 'HT80'
	option disabled '0'

config wifi-device 'wifi2'
	option type 'qcawificfg80211'
	option band '6g'
	option htmode 'HT320'
	option disabled '0'

config wifi-iface 'wifi2g'
	option device 'wifi0'
	option network 'lan'
	option mode 'ap'
	option ifname 'wlan0'
	option ssid 'Example-Home'
	option encryption 'psk2+ccmp'
	option key 'example-passphrase'

config wifi-iface 'wifi5g'
	option device 'wifi1'
	option network 'lan'
	option mode 'ap'
	option ifname 'wlan1'
	option ssid 'Example-Home'
	option encryption 'psk2+ccmp'
	option key 'example-passphrase'

config wifi-iface 'wifi6g'
	option device 'wifi2'
	option network 'lan'
	option mode 'ap'
	option ifname 'wlan2'
	option ssid 'Example-Home'
	option encryption 'ccmp'
	option key 'example-passphrase'

config wifi-iface 'guest2g'
	option device 'wifi0'
	option network 'guest'
	option mode 'ap'
	option ifname 'wlan01'
	option ssid 'Example-Guest'
	option encryption 'psk2+ccmp'
	option key 'example-guest'
	option isolate '1'
	option disabled '1'

config wifi-iface 'guest5g'
	option device 'wifi1'
	option network 'guest'
	option mode 'ap'
	option ifname 'wlan11'
	option ssid 'Example-Guest-5G'
	option encryption 'psk2+ccmp'
	option key 'example-guest'
	option isolate '1'
	option disabled '1'

config wifi-iface 'iot2g'
	option device 'wifi0'
	option network 'iot'
	option mode 'ap'
	option ifname 'wlan06'
	option ssid 'Example-IoT'
	option encryption 'psk2+ccmp'
	option key 'example-iot'
	option disabled '1'

config wifi-iface 'bbss5g'
	option device 'wifi1'
	option network 'lan'
	option mode 'ap'
	option ifname 'wlan13'
	option ssid 'example-mesh-backhaul'
	option encryption 'ccmp'
	option key 'example-backhaul'
W

cat > /etc/config/network <<'NW'

config interface 'loopback'
	option device 'lo'
	option proto 'static'
	option ipaddr '127.0.0.1'
	option netmask '255.0.0.0'

config device
	option name 'br-lan'
	option type 'bridge'
	list ports 'eth1'

config interface 'lan'
	option device 'br-lan'
	option proto 'static'
	option ipaddr '192.168.8.1'
	option netmask '255.255.255.0'

config interface 'wan'
	option device 'eth0'
	option proto 'dhcp'
NW

# GL's guest and iot networks.
uci -q batch >/dev/null <<'N'
set network.guest_dev=device
set network.guest_dev.name=br-guest
set network.guest_dev.type=bridge
set network.guest_dev.bridge_empty=1
set network.guest=interface
set network.guest.device=br-guest
set network.guest.proto=static
set network.guest.ipaddr=192.168.9.1
set network.guest.netmask=255.255.255.0
set network.guest.disabled=1
set network.iot=interface
set network.iot.device=br-iot
set network.iot.proto=static
set network.iot.ipaddr=192.168.10.1
set network.iot.netmask=255.255.255.0
commit network
set dhcp.guest=dhcp
set dhcp.guest.interface=guest
set dhcp.guest.start=100
set dhcp.guest.limit=150
set dhcp.guest.leasetime=12h
commit dhcp
add firewall zone
set firewall.@zone[-1].name=guest
set firewall.@zone[-1].network=guest
set firewall.@zone[-1].input=REJECT
set firewall.@zone[-1].output=ACCEPT
set firewall.@zone[-1].forward=REJECT
add firewall forwarding
set firewall.@forwarding[-1].src=guest
set firewall.@forwarding[-1].dest=wan
commit firewall
N

mkdir -p "$ECM/ecm_db"
echo 0 > "$ECM/gl_front_end_ipv4_stop"
echo 0 > "$ECM/gl_front_end_ipv6_stop"
echo 0 > "$ECM/front_end_ipv4_stop"
echo 0 > "$ECM/front_end_ipv6_stop"
: > "$ECM/ecm_db/defunct_all"
