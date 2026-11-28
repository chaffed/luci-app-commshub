-- The GL panel module's own checks (FIELDS, set_config, switch), run under
-- the router's Lua 5.1 with cjson and a stand-in for UCI and ngx.pipe.
-- The value cases match tests/settings.test.js (the page's checks) and
-- tests/backend.test.sh (the backend's), so the three can't drift apart.
-- Run (in the tests/openwrt image): lua tests/module.test.lua <module>
package.loaded.uci = { cursor = function()
    return {
        get = function(_, c, s, o) return STORE[o] end,
        set = function(_, c, s, o, v) if v ~= nil then STORE[o] = v end end,
        commit = function() COMMITS = COMMITS + 1 end,
    }
end }
STORE, COMMITS, SPAWNED = {}, 0, {}
ngx = { pipe = { spawn = function(args)
    SPAWNED[#SPAWNED + 1] = table.concat(args, " ")
    return { stdout_read_all = function() return '{"ok":true}' end, wait = function() end }
end } }
local M = dofile(arg[1])
local fail = 0
local function ok(cond, name)
    if not cond then fail = fail + 1 end
    print((cond and "ok   " or "FAIL ") .. name)
end

local ip = { ["192.168.20.1"] = true, ["10.44.0.1"] = true, ["172.16.5.1"] = true, ["172.32.0.1"] = false,
    ["8.8.8.1"] = false, ["192.168.20.2"] = false, ["192.168.256.1"] = false, ["192.168.20.1;reboot"] = false, [""] = false }
local good = true
for v, want in pairs(ip) do if M.FIELDS.ipaddr.check(v) ~= want then good = false; print("  ipaddr " .. v) end end
ok(good, "the module accepts exactly the private .1 addresses")

local ssid = { { "Hey Neighbor", true }, { "Joe's \"Wi-Fi\"", true }, { string.rep("x", 32), true }, { string.rep("x", 33), false },
    { string.rep("\195\169", 16), true }, { string.rep("\195\169", 17), false }, { "a\nb", false }, { "", false } }
good = true
for _, c in ipairs(ssid) do if M.FIELDS.ssid.check(c[1]) ~= c[2] then good = false; print("  ssid " .. c[1]) end end
ok(good, "the module accepts network names of up to 32 bytes without control characters")

local lines = { { "", true }, { "the Garcias at 14 Maple", true }, { string.rep("x", 300), true }, { string.rep("x", 301), false },
    { string.rep("\195\169", 150), true }, { string.rep("\195\169", 151), false }, { "a\tb", false }, { "<b>bold</b> & \"quotes\"", true } }
good = true
for _, c in ipairs(lines) do if M.FIELDS.welcome_note.check(c[1]) ~= c[2] then good = false; print("  line " .. c[1]) end end
ok(good, "the module accepts welcome lines of up to 300 bytes without control characters (empty is fine)")

local r = M.set_config({ values = { ssid = "Joe's place", ipaddr = "10.44.0.1", radio_2g = "0", radio_5g = true } })
ok(r.saved == true and STORE.ssid == "Joe's place" and STORE.ipaddr == "10.44.0.1" and STORE.radio_2g == "0" and STORE.radio_5g == "1",
    "set_config stores good values, an apostrophe and a true flag included")
STORE, COMMITS = {}, 0
r = M.set_config({ values = { ssid = "fine", ipaddr = "8.8.8.1" } })
ok(r.err_code == -1 and r.field == "ipaddr" and STORE.ssid == nil and COMMITS == 0, "one bad value: nothing is stored, and the field is named")
r = M.set_config({ values = { enabled = "1" } })
ok(r.err_code == -1 and r.field == "enabled", "the on/off setting can't be changed through set_config")

SPAWNED = {}
M.switch({ on = true }); M.switch({ on = false }); M.switch({ on = "1" })
ok(SPAWNED[1] == "/usr/bin/commshub on" and SPAWNED[2] == "/usr/bin/commshub off" and SPAWNED[3] == "/usr/bin/commshub on",
    "switch runs the backend's on and off, with no shell")
r = M.switch({ on = "yes; reboot" })
ok(r.err_code == -1 and #SPAWNED == 3, "switch refuses anything but on or off")
r = M.get_status()
ok(r.ok == true and SPAWNED[4] == "/usr/bin/commshub status", "get_status runs the backend's status")
r = M.get_devices()
ok(r.ok == true and SPAWNED[5] == "/usr/bin/commshub devices", "get_devices runs the backend's devices (a get_ name: the panel does not log its polling)")

good = true
for _, c in ipairs({ { "", true }, { "county.example.gov", true }, { "a.example.org b.example.com", true }, { "County.Example.GOV", true },
    { "localhost", false }, { "x;reboot.com", false }, { "-bad.example", false }, { "a..b", false }, { "$(id).example", false } }) do
    if M.FIELDS.allow_extra.check(c[1]) ~= c[2] then good = false; print("  allow_extra " .. c[1]) end
end
ok(good, "the module accepts only DNS names (with a dot) in the extra allowed names")

SPAWNED = {}
M.emergency({ on = true }); M.emergency({ on = false }); M.allow_name({ name = "County.Example.gov" })
ok(SPAWNED[1] == "/usr/bin/commshub emergency on" and SPAWNED[2] == "/usr/bin/commshub emergency off" and SPAWNED[3] == "/usr/bin/commshub allow county.example.gov",
    "the Emergency switch and Allow run the backend, with no shell (names in lower case)")
r = M.allow_name({ name = "x;reboot" })
local r2 = M.emergency({ on = "maybe" })
ok(r.err_code == -1 and r2.err_code == -1 and #SPAWNED == 3, "a bad name or a bad switch value runs nothing")
r = M.set_config({ values = { mode = "emergency" } })
ok(r.err_code == -1 and r.field == "mode", "the mode can't be changed through set_config")

local numCases = {
    cap_down_kbps = { { "256", true }, { "16", true }, { "15", false }, { "100001", false }, { "0256", false }, { "1;reboot", false }, { "", false } },
    social_minutes = { { "30", true }, { "5", true }, { "180", true }, { "4", false }, { "181", false }, { "030", false }, { "", false } },
    budget_mb = { { "3000", true }, { "0", true }, { "1000000", true }, { "1000001", false }, { "-5", false }, { "00", false }, { "", false } },
}
for k, cases in pairs(numCases) do
    good = true
    for _, c in ipairs(cases) do if M.FIELDS[k].check(c[1]) ~= c[2] then good = false; print("  " .. k .. " " .. c[1]) end end
    ok(good, "the module checks " .. k .. " as the page and backend do")
end
SPAWNED = {}
M.lift_strict({})
ok(SPAWNED[1] == "/usr/bin/commshub budget lift", "lifting strict caps runs the backend, with no shell")
SPAWNED = {}
M.social({ open = true, minutes = 20 }); M.social({ open = true }); M.social({ open = false })
ok(SPAWNED[1] == "/usr/bin/commshub social open 20" and SPAWNED[2] == "/usr/bin/commshub social open " and SPAWNED[3] == "/usr/bin/commshub social close",
    "social windows open (with or without a length) and close through the backend, with no shell")
local s1 = M.social({ open = true, minutes = 2 }); local s2 = M.social({ open = true, minutes = "5;reboot" }); local s3 = M.social({ open = "maybe" })
ok(s1.err_code == -1 and s2.err_code == -1 and s3.err_code == -1 and #SPAWNED == 3, "a bad length or a bad switch value runs nothing")

local infoCases = {
    nws_zone = { { "", true }, { "ORC039", true }, { "ORZ118", true }, { "orc039", false }, { "ORC039;reboot", false }, { "ORX039", false } },
    nws_grid = { { "", true }, { "PQR/85,39", true }, { "PQR/85,39;id", false }, { "PQ/85,39", false }, { "PQR/85", false } },
    info_contact = { { "", true }, { "hub@example.org", true }, { "a.b+c@mail.example.co", true }, { "x@y.org) $(id", false }, { "no-at.example.org", false } },
    incidents_box = { { "", true }, { "-124.25,43.40,-121.75,44.30", true }, { "-124.25, 43.40, -121.75, 44.30", true }, { "-121,43,-124,44", false },
        { "-124,43,-121", false }, { "-124,43,-121,44;id", false }, { "-190,43,-121,44", false } },
}
for k, cases in pairs(infoCases) do
    good = true
    for _, c in ipairs(cases) do if M.FIELDS[k].check(c[1]) ~= c[2] then good = false; print("  " .. k .. " " .. c[1]) end end
    ok(good, "the module checks " .. k .. " as the page and backend do")
end

SPAWNED = {}
M.post_bulletin({ source = "County", text = "Water at the fairgrounds; bring containers" })
M.remove_bulletin({ id = "1795878350123" }); M.refresh_info({})
ok(SPAWNED[1] == "/usr/bin/commshub bulletin add County Water at the fairgrounds; bring containers"
    and SPAWNED[2] == "/usr/bin/commshub bulletin remove 1795878350123" and SPAWNED[3] == "/usr/bin/commshub info refresh",
    "bulletins and refresh run the backend with no shell (the text is one argument)")
local bad1 = M.post_bulletin({ text = "" }); local bad2 = M.post_bulletin({ text = "a\nb" }); local bad3 = M.remove_bulletin({ id = "1;reboot" })
local bad4 = M.post_bulletin({ text = string.rep("x", 301) })
ok(bad1.err_code == -1 and bad2.err_code == -1 and bad3.err_code == -1 and bad4.err_code == -1 and #SPAWNED == 3,
    "an empty, multi-line or too-long bulletin, or a bad id, runs nothing")

SPAWNED = {}
M.fetch_archive({ name = "ready.gov_en_all" }); M.remove_archive({ name = "ready.gov_en_all" }); M.install_reader({})
ok(SPAWNED[1] == "/usr/bin/commshub library fetch ready.gov_en_all" and SPAWNED[2] == "/usr/bin/commshub library remove ready.gov_en_all"
    and SPAWNED[3] == "/usr/bin/commshub library reader", "the library methods run the backend's library commands, with no shell")
good = true
for _, n in ipairs({ "../etc/passwd", "a b", "x;reboot", "", string.rep("a", 65) }) do
    r = M.fetch_archive({ name = n })
    if not (r.err_code == -1 and r.field == "name") then good = false end
    r = M.remove_archive({ name = n })
    if not (r.err_code == -1 and r.field == "name") then good = false end
end
ok(good and #SPAWNED == 3, "archive names with paths, spaces or shell characters are refused before anything runs")

print(fail == 0 and "\nall checks passed" or ("\n" .. fail .. " check(s) failed"))
os.exit(fail == 0 and 0 or 1)
