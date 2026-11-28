# OpenWrt 23.05, the release GL.iNet firmware 4.x is built on, with LuCI
# and Lua (cjson, UCI) for the GL panel module's stand-in. For the tests.
FROM openwrt/rootfs:x86-64-23.05.6
# dnsmasq-full (nftset), as on GL.iNet firmware: Emergency mode needs it.
# Downloads are retried (retry.sh): OpenWrt's servers sometimes refuse CI.
COPY retry.sh /tmp/retry.sh
RUN . /tmp/retry.sh && mkdir -p /var/lock /var/run && retry opkg update && retry opkg install luci-light lua lua-cjson libuci-lua && \
	opkg remove dnsmasq && retry opkg install dnsmasq-full && rm -rf /tmp/opkg-lists /tmp/retry.sh
