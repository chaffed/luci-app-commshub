# luci-app-commshub

Comms Hub: Turns a GL.iNet / OpenWrt router into a neighborhood emergency hub: an open, filtered Wi-Fi network for texting, calling and email, with a cached local information page. An OpenWrt package with pages in LuCI and in the GL.iNet admin panel (firmware 4.x).

## Working on this repo

- Built from the `openwrt-router-app` skill's template; that skill's references hold the LuCI, GL.iNet panel, packaging and testing rules this app follows. Load it before touching the web UI, the GL panel, the package scripts or the tests.
- Spec and slices: issue #1 and its sub-issues. Neighbor-facing wording stays calm ("Hey Neighbor"), never alarmist.
- **Settings are described once**, in `schema()` in `htdocs/luci-static/resources/commshub/common.js`; LuCI's `settings.js` and the GL panel's form (`gl.js`) are drawn from it. A new setting also needs `FIELDS` in `root/usr/lib/oui-httpd/rpc/commshub`, a default in `root/etc/config/commshub`, and reading in the backend's `load_config` with a fallback and a check. `node tests/settings.test.js` checks; value checks are mirrored in the page (`KINDS`), the module and the backend, with the same cases in `settings.test.js`, `module.test.lua` and `backend.test.sh`.
- **Router changes** happen only in `apply_locked` in the backend: only sections named `commshub*` are added to network, wireless, dhcp and firewall, never an edit to the household's own sections; `/etc/commshub/applied` is written before changing anything; switching off removes every `commshub*` section and restores acceleration. The test is byte-identical `uci export` before on and after off (`tests/backend.test.sh`, `tests/install.test.sh`, `tests/web.test.js`). Never change another config any other way.
- The on/off setting (`enabled`) is changed only by `commshub on/off/revert` (the Overview's switch), never by the Settings forms or `set_config`.
- Strings passed to `.format()` write a literal percent as `%%` (the settings test checks).
- **The library** (`library_*`, `do_reader`, `do_fetch` in the backend): Kiwix's static musl `kiwix-serve` and ZIM archives on the USB drive under `commshub/`. The reader's tarball SHA-256s are pinned in `kiwix_build` (checked against Kiwix's MD5 lists when pinned); an archive's SHA-256 comes from Kiwix's `.meta4` and is checked before the file replaces anything. Only names in `CATALOG` can be fetched or removed. Nothing is written unless `find_drive` says the folder is on a real drive (an unplugged drive's mount point is RAM). Every `rm` in it names a path under `${DRIVE:?}/commshub/` (Claude Code's safety check refuses removals that could expand to `/`). procd runs kiwix-serve as the `library` instance while `commshub library ready`.
- Tests: `node tests/settings.test.js`; `sh tests/backend.test.sh`, `sh tests/install.test.sh`, `sh tests/library.test.sh` (Docker; the library test serves a stand-in Kiwix from this machine and caches the real reader and a 3 MB archive in `.test-out/kiwix-cache`, which `web.test.js` needs too); `lua tests/module.test.lua <module>` in the `tests/openwrt` image (CI runs it); `node tests/web.test.js` (Docker + Chrome + `npm install --no-save playwright-core`; screenshots in `.test-out/web/`, look at them). `tests/fixtures/gl-router.sh` makes a container look like a GL-BE9300 (invented names and keys). Test output goes to `.test-out/` because Docker Desktop on macOS doesn't share the system temp folder.
- Release: bump `PKG_VERSION` in the Makefile and `VERSION` in the backend, tag `vX.Y.Z`, push the tag; CI attaches the .ipk to a GitHub release. Adding it to `openwrt-packages` is the owner's call.

## Facts learned the hard way

- **`uci -t <dir>` does not isolate a commit.** libuci always reads the default `/tmp/.uci` too, so `uci -t mine commit network` also saves changes someone else staged for `network`. The backend moves others' staged files for the configs it changes aside (`stash_others`) and puts them back after; a run cut short leaves them in `/var/run/commshub/stash`, restored first next time.
- **A job started from rpcd with `&` gets killed** when the plugin call ends (the switch looked stuck; the daemon's minute check finished it). `commshub on/off` detach with `start-stop-daemon -S -b -m -p <pidfile> -x /usr/bin/commshub -- apply`.
- `status` reports on only once the change is complete (`hash` is written last in `applied`), not from the record written before the change.
- The plain `openwrt/rootfs` image has no `/etc/config/network` (it is made at first boot), so `uci set network.…` fails with "Entry not found"; the fixture writes one. Without netifd, `fw4 print` leaves a zone's device set empty: which devices are in the zone is only checked on the router.
- LuCI shows a field's validation message as a tooltip (`.cbi-input-invalid`), not as page text. Playwright's unquoted `text=…` is a loose match (it matched while the page still said off): quote exact texts.
- GL-BE9300: Wi-Fi interface names are GL's own (`wlan0`, `wlan01`… on radio `wifi0`); the hub uses `wlan08`/`wlan18`. Acceleration is paused through `/sys/kernel/debug/ecm/gl_front_end_ipv{4,6}_stop` (GL's own switch, used by its IPv6 setting) and existing flows dropped with `ecm_db/defunct_all`. GL's nginx listens on port 80/443 on every address: the hub's zone must keep input REJECT for them.
- **GL-BE9300 Wi-Fi restarts:** GL's `wifi reload` is just `ubus call network reload`. It starts new interfaces but never removes deleted ones: after "off" the open network kept broadcasting with no bridge behind it. `wifi up wifi1` (one radio) removes them but breaks the 5 + 6 GHz multi-link (MLO, `mld0`) home network: the link on the radio not restarted lost its SSID, and restarting that one broke the other. A full `wifi` (every radio at once, as GL's panel does) brings everything back. The backend uses `wifi` when a radio is `qcawificfg80211`, `wifi reload` elsewhere. Check all of `wlan0 wlan1 wlan12 wlan13 wlan2 wlan22` have an SSID after any hub change.
- GL's Qualcomm driver tells `iw … station dump` nothing (0 stations even on the home network); `wlanconfig <if> list sta` lists each station on a line starting with its MAC.
- The 5 GHz open network starts about 8 s after 2.4 GHz (the driver scans for a channel first); GL made it the radio's MBSSID transmitting interface (`Set tx-vap wlan18`) while on.
- **uhttpd serves only world-readable files**, even as root. `commshub on` started from rpcd/the panel runs with umask 077, so the page came out `-rw-------` and every request fell through to the 404 handler (the redirect). `write_page` sets 755/644 itself. Phones need a 200–399 answer to show a sign-in page: Android treats a 404 as plain "no internet", so unknown paths get a CGI 302 (`-E /cgi-bin/portal`), not the page with a 404.
- Docker Desktop does not share the macOS temp folder (the session scratchpad included): a container sees an empty mount. Put anything a container needs under `.test-out/`.
- Kiwix: `library.kiwix.org` answers the catalog with a 301 (use `curl -L`); the catalog's `length` differs slightly from the `.meta4` `<size>`, which is the real one. Kiwix's plain `linux-x86_64` build is glibc and does not start on OpenWrt; use the `-musl` builds.
- fw4 reloads by flushing rules: after "off" the hub's chains stay as empty chains (nothing jumps to them) until the firewall restarts or the router reboots. Harmless.

## Agent skills

### Issue tracker

GitHub Issues on chaffed/luci-app-commshub, through `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
