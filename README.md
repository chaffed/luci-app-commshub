# Comms Hub

Turns a GL.iNet / OpenWrt router into a neighborhood emergency hub: an open, filtered Wi-Fi network for texting, calling and email, with a cached local information page.

An OpenWrt package (`luci-app-commshub`) with pages in LuCI (Services → Comms Hub) and in the GL.iNet admin panel (Applications → Comms Hub). Tested on OpenWrt 23.05, the release GL.iNet firmware 4.x is built on.

## Install

Download the `.ipk` from the [latest release](https://github.com/chaffed/luci-app-commshub/releases/latest), copy it to the router and run:

```sh
opkg update
opkg install /tmp/luci-app-commshub_*.ipk
```

## Build

```sh
scripts/build-ipk.sh        # writes dist/luci-app-commshub_<version>-r<release>_all.ipk
```

No OpenWrt SDK needed: the package is architecture independent.

## License

MIT
