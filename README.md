# Comms Hub

Turns a GL.iNet / OpenWrt router into a neighborhood emergency hub. When cell service and home internet are down, the household with an uplink (satellite, cellular, a surviving wired line) switches the hub on. Neighbors join an open Wi-Fi network, **Hey Neighbor**, to text, call over Wi-Fi calling, use messaging apps and email, and read a cached information page. Nothing else gets through, so a small data plan and a battery last for days.

It follows the plan in [neighborhood-emergency-comms-hub](https://github.com/chaffed/neighborhood-emergency-comms-hub). The work is tracked in [issue #1](https://github.com/chaffed/luci-app-commshub/issues/1).

An OpenWrt package (`luci-app-commshub`) with pages in the GL.iNet admin panel (Applications → Comms Hub) and in LuCI (Services → Comms Hub). Built for a GL-BE9300 (Flint 3) on GL firmware 4.10 (OpenWrt 23.05).

## What works so far

- **Hey Neighbor, always on (Prepared mode).** Switching the hub on adds the open network "Hey Neighbor" on 2.4 and 5 GHz (devices kept apart from each other), its own address range (192.168.20.0/24, IPv4 only, 2-hour leases) and firewall zone. There is no internet on it.
- **A welcome page.** Anyone who joins sees a one-screen page: what the network is, who runs it (a line you set), a note, "call 911", and how to get ready (Wi-Fi calling, a short message for family, a power bank). Phones treat the network as "sign-in needed": they show the page and keep using cellular for their data. Any plain web address, or `hub.lan`, opens it; from your home network you can preview it at the router's address, port 8480.
- **An offline library.** With a USB drive plugged in, the Overview offers a copy of ready.gov (English and Spanish, about 2 GB each) from Kiwix's archives. Downloads happen only when you click, over your home internet, with the size shown first; each file is checked against Kiwix's SHA-256 before use, and an interrupted download carries on where it stopped. While the hub is on, neighbors read it from the welcome page's "Read offline" links, with no internet needed. The reader (Kiwix's `kiwix-serve`, about 20 MB) is downloaded the same way and checked against a pinned hash.
- **Emergency mode.** One switch, no Wi-Fi restart: neighbors who tap **Connect** on the welcome page can text over Wi-Fi calling, use iMessage, RCS, WhatsApp and Signal, email from mail apps, and reach official sites (weather.gov, fema.gov, ready.gov) for 12 hours. Everything else is blocked: the hub's own DNS answers only allowlisted names, and the firewall lets a connected device reach only the addresses those names returned, on the ports those services use. Phones that connected are told they are online, so they stay on Hey Neighbor. The Overview lists names phones asked for that were refused, with a button to allow each; Settings can turn the mail tier off or add names.
- **A news page.** `hub.lan/info.html`, linked from the welcome page: your bulletins (posted from the Overview; the newest also shows on the welcome page), weather alerts and the forecast from the National Weather Service for the county and grid point you set, and, in Oregon, evacuations, open shelters, fires and road incidents in an area you set, from the public feeds behind Oregon Emergency Management's Public RAPTOR map. Fetched on a schedule while the router has internet; each section says when it was updated and keeps its last good copy when the router is offline.
- **Fair shares and a daily data budget.** Each device on Hey Neighbor is capped (256 kbit/s down, 128 up by default: enough for a Wi-Fi call or email, too slow for video). Hey Neighbor's data is counted against a daily budget (3,000 MB by default; your own devices are not counted). When it is used up, tighter caps apply until midnight, and the welcome page says so; you can lift them from the Overview. Android phones are told the network is metered. Daily totals are kept so you can tune the numbers after a drill.
- **A Devices tab.** In the GL.iNet panel and in LuCI: every device on Hey Neighbor now (its name, address, band, signal and how long it has been connected), each one's data today and its speed right now, and in Emergency mode until when its Connect lasts. Devices that left today stay listed with what they used. Look only, and no MAC addresses.
- **Timed social-media windows.** In Emergency mode you can open Facebook, Messenger and X for a short window (30 minutes by default) when neighbors need to check on family; relaying official posts as bulletins comes first. While open, each device is capped (256 kbit/s by default, the lowest at which Facebook still loads; video stalls) and X's video host stays blocked; the welcome and news pages say until when. The window closes by itself when its time is up, when half the day's data budget is used, or when Emergency mode ends.
- **Off means untouched.** Nothing outside Comms Hub's own settings changes while the hub is off. Switching on only *adds* sections named `commshub*`; your home network, Wi-Fi, DNS and firewall sections are never edited, and switching off (or removing the package) puts those configs back byte for byte.
- **All the planned slices are in** ([issue #1](https://github.com/chaffed/luci-app-commshub/issues/1)); next are drills with real phones and tuning the allowlist and numbers.

## Before you switch it on

- **Wi-Fi restarts** when the hub is switched on or off, and when its network name, address or bands change while it is on (the welcome page's lines don't): all of the router's Wi-Fi restarts together (on a GL-BE9300 the home Wi-Fi is gone for about a minute) and devices reconnect by themselves.
- **Hardware acceleration is paused while the hub is on**, so that the router sees, counts and limits every connection. Your home network's top speed is lower until the hub is off; speed tests (ISPy, for example) show it.
- **6 GHz is not used:** Wi-Fi rules don't allow an open network there.

## Install

Download the `.ipk` from the [latest release](https://github.com/chaffed/luci-app-commshub/releases/latest), copy it to the router and run:

```sh
opkg install /tmp/luci-app-commshub_*.ipk
```

Installing leaves the hub off. Removing the package switches it off first.

From the command line: `commshub on`, `commshub off`, `commshub status`.

## Build and test

```sh
scripts/build-ipk.sh          # writes dist/luci-app-commshub_<version>-r<release>_all.ipk
node tests/settings.test.js   # settings agree across the pages, the panel module and the backend
sh tests/backend.test.sh      # on/off on a stand-in GL-BE9300 (Docker)
sh tests/install.test.sh      # install, upgrade, remove, reinstall (Docker)
sh tests/emergency.test.sh    # Prepared and Emergency modes with real dnsmasq-full and nftables (Docker)
sh tests/social.test.sh       # social-media windows with real dnsmasq-full and nftables (Docker)
sh tests/caps.test.sh         # caps and budget: the backend, then real traffic through the rules (Docker, --privileged)
sh tests/info.test.sh         # the news page against a stand-in for the weather and incident feeds (Docker)
sh tests/library.test.sh      # the library against a stand-in for Kiwix's servers (Docker; run before web.test.js)
node tests/web.test.js        # both web UIs in Chrome (Docker; npm install --no-save playwright-core)
```

No OpenWrt SDK needed: the package is architecture independent.

## License

MIT
