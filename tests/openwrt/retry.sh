# retry COMMAND...: run it up to 5 times until it succeeds, waiting
# 15, 30, 45 and 60 s between tries (2.5 minutes in all: refusals come
# in spells). OpenWrt's download servers sometimes refuse GitHub's runners
# for a while (Nov 2026: opkg update failed three runs in a row), which
# failed CI for reasons that have nothing to do with the code.
# Sourced by tests/openwrt/Dockerfile and the container tests.
# shellcheck shell=sh
retry() {
	_n=1
	until "$@"; do
		[ "$_n" -ge 5 ] && { echo "retry: gave up after $_n tries: $*" >&2; return 1; }
		echo "retry: try $_n failed, again in $((_n * 15)) s: $*" >&2
		sleep $((_n * 15))
		_n=$((_n + 1))
	done
}
