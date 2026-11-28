/*
 * The pages in a real browser: OpenWrt 23.05 with LuCI in a container made
 * to look like a GL-BE9300 (tests/fixtures/gl-router.sh), the package's
 * files copied in, Chrome driven by playwright-core.
 *   - LuCI: the Overview says the hub is off, the switch asks first and
 *     turns it on; a network name with markup is shown as text; Settings
 *     saves a name with quotes and refuses a public address.
 *   - The library: a USB drive (a Docker volume) holding the real x86-64
 *     kiwix-serve and a small real archive (from tests/library.test.sh's
 *     cache: run that first) listed as Ready.gov; the Overview lists it,
 *     a download asks first and shows its size, procd serves it while the
 *     hub is on, and Remove takes it away.
 *   - GL.iNet panel: tests/gl/panel.html stands in for the panel (it loads
 *     the view file the way the panel does) and tests/gl/rpc.lua for its
 *     /rpc (the panel's argument check and its limited ngx.pipe), running
 *     the real Lua module. The switch turns the hub off and the router is
 *     back as it was; Settings refuses a bad address and saves a good one.
 * The container has no Wi-Fi or network stack to restart: the backend's
 * no-reload flag (/var/run/commshub/no-reload) is set.
 *
 * Needs docker, Google Chrome and: npm install --no-save playwright-core
 * APP_CHROME=/path/to/chrome picks another Chromium; APP_KEEP=1 leaves the
 * container running (http://127.0.0.1:18580, root / luci-test).
 * Screenshots go to .test-out/web/.
 * Run: node tests/web.test.js
 */
var fs = require('fs'), path = require('path'), cp = require('child_process'), http = require('http');

var ROOT = path.join(__dirname, '..');
var NAME = 'commshub-test-web', IMAGE = 'commshub-test-web', PORT = 18580, HUB_PORT = 18581, LIB_PORT = 18583;
/* The library's reader and a small archive, from tests/library.test.sh's cache. */
var KCACHE = path.join(ROOT, '.test-out', 'kiwix-cache');
var WEB = 'http://127.0.0.1:' + PORT, ROOT_PW = 'luci-test';
var SHOTS = path.join(ROOT, '.test-out', 'web');
var MARKUP = '<img src=x onerror=window.__x=1>';

var playwright;
try { playwright = require('playwright-core'); }
catch (e) { console.error('playwright-core is not installed. Run: npm install --no-save playwright-core'); process.exit(2); }

var fail = 0;
function ok(cond, name) { if (!cond) fail++; console.log((cond ? 'ok   ' : 'FAIL ') + name); return cond; }
function sleep(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }
function docker(args, input) { return cp.execFileSync('docker', args, { input: input, encoding: 'utf8', stdio: [ 'pipe', 'pipe', 'pipe' ] }); }
function router(script) { return docker([ 'exec', '-i', NAME, 'sh', '-s' ], script); }
function get(url) {
	return new Promise(function(resolve, reject) { http.get(url, function(res) { res.resume(); resolve(res.statusCode); }).on('error', reject); });
}
/* One request, redirects not followed: { status, location, body }. */
function fetchRaw(url, host) {
	return new Promise(function(resolve, reject) {
		var u = new URL(url);
		http.get({ hostname: u.hostname, port: u.port, path: u.pathname, headers: { Host: host || u.host } }, function(res) {
			var body = '';
			res.setEncoding('utf8');
			res.on('data', function(c) { body += c; });
			res.on('end', function() { resolve({ status: res.statusCode, location: res.headers.location || '', type: res.headers['content-type'] || '', body: body }); });
		}).on('error', reject);
	});
}
var SNAP = 'for c in network wireless dhcp firewall; do uci export $c; done | md5sum';

/* The welcome page as a phone sees it, light and dark: the pictures
 * must load (naturalWidth > 0), not fall through to the portal. */
async function shootWelcome(browser, url, name) {
	var loaded = true;
	for (var scheme of [ 'light', 'dark' ]) {
		var ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: scheme });
		var p = await ctx.newPage();
		await p.goto(url, { waitUntil: 'load' });
		loaded = loaded && await p.evaluate(function() {
			var im = Array.prototype.slice.call(document.images);
			return im.length >= 3 && im.every(function(i) { return i.complete && i.naturalWidth > 0; });
		});
		await p.screenshot({ path: path.join(SHOTS, 'welcome-' + name + '-' + scheme + '.png'), fullPage: true });
		await ctx.close();
	}
	return loaded;
}

async function waitFor(fn, ms) {
	for (var t = 0; t < ms; t += 250) { if (await fn()) return true; await sleep(250); }
	return false;
}

(async function() {
	var browser, problems = [];
	fs.mkdirSync(SHOTS, { recursive: true });
	try {
		docker([ 'build', '-q', '--platform', 'linux/amd64', '-t', IMAGE, path.join(ROOT, 'tests', 'openwrt') ]);
		if (!fs.existsSync(path.join(KCACHE, 'alpinelinux_en_all_maxi_2026-10.zim')))
			throw new Error('run tests/library.test.sh first: it fills .test-out/kiwix-cache');
		try { docker([ 'rm', '-f', NAME ]); } catch (e) { /* not running */ }
		try { docker([ 'volume', 'rm', '-f', NAME + '-usb' ]); } catch (e) { /* none */ }
		docker([ 'run', '-d', '--platform', 'linux/amd64', '--name', NAME, '-p', '127.0.0.1:' + PORT + ':80', '-p', '127.0.0.1:' + HUB_PORT + ':8480', '-p', '127.0.0.1:' + LIB_PORT + ':8481',
			'-v', NAME + '-usb:/mnt/usb', '-v', KCACHE + ':/kcache:ro',
			'-v', path.join(ROOT, 'luci-app-commshub') + ':/pkg:ro', '-v', path.join(ROOT, 'tests') + ':/tests:ro', IMAGE, '/sbin/init' ]);
		for (var i = 0; i < 100; i++) {
			try { if (await get(WEB + '/cgi-bin/luci/')) break; } catch (e) { /* not up yet */ }
			await sleep(300);
		}
		router([
			'set -e',
			'mkdir -p /var/run/commshub && touch /var/run/commshub/no-reload',
			'sh /tests/fixtures/gl-router.sh /tmp/ecm',
			'cp -R /pkg/root/. /',
			'cp -R /pkg/htdocs/. /www/',
			'chmod 755 /usr/bin/commshub /usr/libexec/rpcd/luci.commshub /etc/init.d/commshub',
			'sh /etc/uci-defaults/80_commshub',
			/* The GL panel stand-in, served by uhttpd. */
			'mkdir -p /www/gl && cp /tests/gl/panel.html /www/gl/panel.html',
			'cp /tests/gl/rpc.lua /www/cgi-bin/gl-rpc && chmod 755 /www/cgi-bin/gl-rpc',
			'printf "%s\\n%s\\n" ' + ROOT_PW + ' ' + ROOT_PW + ' | passwd root >/dev/null 2>&1',
			/* A drive with the reader and one archive (the small test one, named as Ready.gov). */
			'mkdir -p /mnt/usb/commshub/bin /mnt/usb/commshub/library',
			'tar -xzOf /kcache/kiwix-tools_linux-x86_64-musl-3.8.2.tar.gz kiwix-tools_linux-x86_64-musl-3.8.2/kiwix-serve > /mnt/usb/commshub/bin/kiwix-serve',
			'chmod 755 /mnt/usb/commshub/bin/kiwix-serve && echo 3.8.2 > /mnt/usb/commshub/bin/version',
			'cp /kcache/alpinelinux_en_all_maxi_2026-10.zim /mnt/usb/commshub/library/ready.gov_en_all.zim',
			'printf "date=2026-10\\nsize=3208151\\nsha256=730ffb68\\n" > /mnt/usb/commshub/library/ready.gov_en_all.meta'
		].join('\n'));
		var before = router(SNAP);

		browser = await playwright.chromium.launch(process.env.APP_CHROME ? { executablePath: process.env.APP_CHROME } : { channel: 'chrome' });
		var page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();

		/* ------------------------------------------------------------ LuCI */
		await page.goto(WEB + '/cgi-bin/luci/');
		await page.fill('input[name=luci_username]', 'root');
		await page.fill('input[name=luci_password]', ROOT_PW);
		await Promise.all([ page.waitForNavigation(), page.press('input[name=luci_password]', 'Enter') ]);
		/* Script errors count from here on (the login page answers 403). */
		page.on('pageerror', function(e) { problems.push('page error: ' + e.message); });
		page.on('console', function(m) { if (m.type() === 'error') problems.push('console: ' + m.text()); });

		await page.goto(WEB + '/cgi-bin/luci/admin/services/commshub/overview');
		await page.waitForSelector('text="The hub is off."', { timeout: 15000 });
		ok(await page.isVisible('text=Hey Neighbor'), 'LuCI Overview: the hub is off and names the network it would add');
		await page.screenshot({ path: path.join(SHOTS, 'luci-off.png') });
		var libText = await page.textContent('#commshub-library');
		ok(/Ready\.gov \(English\)/.test(libText) && /On the drive: Oct 2026, 3 MB/.test(libText), 'LuCI Overview: the library lists the archive on the drive, with its date and size');
		ok(/Ready\.gov \(Español\)/.test(libText) && /Download \(about 2\.0 GB\)/.test(libText), 'LuCI Overview: an archive not downloaded offers a download with its size');
		ok(/served while the hub is on/.test(libText), 'LuCI Overview: says the library is served only while the hub is on');
		await page.click('button[data-archive="ready.gov_es_all"]');
		await page.waitForSelector('text=over your home internet', { timeout: 5000 });
		ok(await page.isVisible('text=About 2.0 GB from kiwix.org'), 'LuCI: a download asks first, with its size');
		await page.click('.modal button:has-text("Cancel")');
		ok(!/"job":"fetch/.test(router('commshub status')), 'LuCI: cancelling starts no download');

		await page.click('#commshub-switch');
		await page.waitForSelector('text=Switch the hub on?', { timeout: 5000 });
		ok(await page.isVisible('text=your home Wi-Fi is gone for about a minute'), 'LuCI: the switch warns about the Wi-Fi restart before anything happens');
		ok(router('uci -q get commshub.main.enabled').trim() === '0', 'LuCI: nothing changes until the warning is confirmed');
		await page.click('.modal button:has-text("Switch on")');
		await page.waitForSelector('text="The hub is on."', { timeout: 30000 });
		if (process.env.APP_DEBUG) console.log('PAGE: ' + (await page.textContent('.cbi-section')) + '\nROUTER: ' + router('commshub status; uci show wireless | grep -c commshub; true'));
		ok(router('uci -q get wireless.commshub2g.ssid').trim() === 'Hey Neighbor', 'LuCI: Switch on adds the open network on the router');
		ok(await page.isVisible('text=Prepared mode: no internet on this network'), 'LuCI Overview: says the open network is in Prepared mode, no internet');
		ok(await waitFor(function() { return /"web":true/.test(router('commshub status')); }, 20000), 'the service starts the welcome page server once the hub is on');
		/* What phones ask to find out whether they are online: the page
		 * must come back (a portal), never Apple's "Success" or Android's 204. */
		var HUB = 'http://127.0.0.1:' + HUB_PORT;
		var apple = await fetchRaw(HUB + '/hotspot-detect.html', 'captive.apple.com');
		ok(apple.status === 302 && apple.location === 'http://192.168.20.1/' && !/Success/.test(apple.body), 'iPhone check: redirected to the hub, not "Success", so the phone shows its sign-in sheet');
		var android = await fetchRaw(HUB + '/generate_204', 'connectivitycheck.gstatic.com');
		ok(android.status === 302 && android.location === 'http://192.168.20.1/', 'Android check: a redirect (not 204, not 404), so the phone shows its sign-in notice');
		var home = await fetchRaw(HUB + '/', '192.168.20.1');
		ok(home.status === 200 && /<h1>Hey Neighbor<\/h1>/.test(home.body) && !/<script/i.test(home.body), 'the hub address serves the welcome page (200, no scripts)' + (home.status === 200 ? '' : ': got ' + home.status + ' ' + home.location));
		await page.reload();
		await page.waitForSelector('a[href="http://192.168.8.1:8480/"]', { timeout: 20000 });
		ok(true, 'LuCI Overview: links to a preview of the welcome page from the home network');
		ok(await waitFor(function() { return /"running":true/.test(router('commshub status')); }, 30000), 'hub on: procd starts the library (kiwix-serve) from the drive');
		var book = await fetchRaw('http://127.0.0.1:' + LIB_PORT + '/content/ready.gov_en_all', '192.168.20.1:8481');
		ok(book.status === 200 || book.status === 302, 'the library serves the archive at the page\'s link (' + book.status + ')');
		var welcome = await fetchRaw(HUB + '/', '192.168.20.1');
		ok(welcome.body.indexOf('href="http://192.168.20.1:8481/content/ready.gov_en_all"') >= 0, 'the welcome page links to the library');
		await page.waitForSelector('text=Neighbors can read it now', { timeout: 15000 });
		ok(true, 'LuCI Overview: says neighbors can read the library now');
		var pic = await fetchRaw(HUB + '/art/day.png', '192.168.20.1');
		ok(pic.status === 200 && pic.type.indexOf('image/png') === 0, 'the page server serves the pictures as PNG (' + pic.status + ' ' + pic.type + ')');
		ok(await shootWelcome(browser, HUB + '/', 'prepared'), 'the welcome page in Prepared mode shows the day picture and icons, light and dark');

		/* Emergency mode: no Wi-Fi restart, so no Wi-Fi warning. */
		var radios = router('for c in network wireless; do uci export $c; done | md5sum');
		await page.click('#commshub-emergency');
		await page.waitForSelector('text=Switch Emergency mode on?', { timeout: 5000 });
		ok(await page.isVisible('.modal >> text=Wi-Fi does not restart'), 'LuCI: the Emergency switch asks first, and says Wi-Fi does not restart');
		await page.click('.modal button:has-text("Switch on")');
		await page.waitForSelector('text="Emergency mode is on."', { timeout: 30000 });
		ok(router('uci -q get commshub.main.mode').trim() === 'emergency' && router('for c in network wireless; do uci export $c; done | md5sum') === radios,
			'LuCI: Emergency mode is on, and the network and Wi-Fi configs are untouched');
		ok(await waitFor(async function() { return (await fetchRaw(HUB + '/', '192.168.20.1')).body.indexOf('action="/cgi-bin/connect"') >= 0; }, 15000),
			'the welcome page now has the Connect button');
		ok(await shootWelcome(browser, HUB + '/', 'emergency'), 'the welcome page in Emergency mode shows the evening picture and icons, light and dark');
		router('printf "youtube.com 9\\nexample-county.gov 2\\n" > /var/run/commshub/refused');
		await page.waitForSelector('#commshub-refused >> text=example-county.gov', { timeout: 15000 });
		await page.click('button[data-allow="example-county.gov"]');
		ok(await waitFor(function() { return router('uci -q get commshub.main.allow_extra || true').trim() === 'example-county.gov'; }, 15000),
			'LuCI: Allow adds a refused name to the extra allowed names');

		/* A social-media window, from the Emergency Overview. */
		await page.waitForSelector('#commshub-social-section >> text=Open for 30 minutes', { timeout: 15000 });
		await page.click('#commshub-social');
		await page.waitForSelector('#commshub-social-section >> text=are open until', { timeout: 15000 });
		ok(/"social":\{"open":true/.test(router('commshub status')) && await waitFor(async function() {
			return (await fetchRaw(HUB + '/', '192.168.20.1')).body.indexOf('Facebook, Messenger and X are open until') >= 0;
		}, 15000), 'LuCI: a social window opens, and the welcome page says until when');
		await page.click('#commshub-social');
		await page.waitForSelector('#commshub-social-section >> text=Open for 30 minutes', { timeout: 15000 });
		ok(/"social":\{"open":false/.test(router('commshub status')), 'LuCI: Close now closes it');

		/* Data: today's use and the caps. */
		var dataText = await page.textContent('#commshub-data');
		ok(/Today: .* of 3\.0 GB \(0%\)/.test(dataText) && /up to 256 kbit\/s down and 128 kbit\/s up/.test(dataText), 'LuCI Overview: today\'s data against the budget, and the caps');
		/* (No NET_ADMIN here, so no firewall sets: the strict switch itself is
		 * covered by tests/caps.test.sh. Here: the numbers as the page shows them.) */
		router('printf "$(date +%Y-%m-%d) 1500000000 300000000 0 0\\n" > /var/run/commshub/usage');
		await page.waitForSelector('#commshub-used >> text=(60%)', { timeout: 15000 });
		ok(/Today: 1\.8 GB of 3\.0 GB \(60%\)/.test(await page.textContent('#commshub-used')), 'LuCI Overview: today\'s use as a share of the budget');
		router('rm -f /var/run/commshub/usage');

		/* A bulletin: posted in LuCI, on both pages as text. */
		router('mkdir -p /var/state && touch /var/state/dnsmasqsec');
		await page.fill('#commshub-bulletin-source', 'County');
		await page.fill('#commshub-bulletin-text', 'Water at the fairgrounds until 6 PM. ' + MARKUP);
		await page.click('#commshub-post');
		await page.waitForSelector('#commshub-bulletins >> text=Water at the fairgrounds', { timeout: 15000 });
		ok(true, 'LuCI: a bulletin is posted and listed');
		var news = (await fetchRaw(HUB + '/info.html', '192.168.20.1')).body, home = (await fetchRaw(HUB + '/', '192.168.20.1')).body;
		ok(news.indexOf('Water at the fairgrounds until 6 PM. &lt;img src=x') >= 0 && home.indexOf('Water at the fairgrounds') >= 0 && news.indexOf('<img') < 0,
			'the bulletin is on the news page and the welcome page, as text');
		ok(!(await page.evaluate(function() { return window.__x; })), 'LuCI: the bulletin\'s markup does not run');
		await page.screenshot({ path: path.join(SHOTS, 'luci-on.png') });

		/* Devices: a stand-in Wi-Fi driver (one phone on 2.4 GHz), its lease
		 * with markup for a name, and today's use (no firewall sets here:
		 * the counting itself is covered by tests/caps.test.sh). */
		var NAMEMARK = '<img/src=x/onerror=window.__x=1>';
		router('printf \'#!/bin/sh\\necho "ADDR AID CHAN TXRATE RXRATE RSSI"\\n[ "$1" = "$(uci -q get wireless.commshub2g.ifname)" ] && echo "AA:BB:CC:00:00:50    2   40 263M    234M  -64     -67     -56    0      0   65535  EPsR   EQO NULL    0          b         433300            AWPS             gGR 01:02:03     RSN"\\nexit 0\\n\' > /usr/sbin/wlanconfig && chmod 755 /usr/sbin/wlanconfig');
		router('echo "1700000000 aa:bb:cc:00:00:50 192.168.20.50 ' + NAMEMARK + ' 01:aa" >> /tmp/dhcp.leases');
		router('printf "day $(date +%Y-%m-%d)\\n192.168.20.50 3000000 400000 0 0\\n192.168.20.60 1200000 0 0 0\\n" > /var/run/commshub/devuse');
		router('echo "192.168.20.50 $(( $(date +%s) + 3600 ))" >> /var/run/commshub/authorized');
		await page.goto(WEB + '/cgi-bin/luci/admin/services/commshub/devices');
		await page.waitForSelector('#commshub-devices-table', { timeout: 15000 });
		var devText = await page.textContent('#commshub-devices-section');
		ok(/1 device on the open network now/.test(devText) && devText.indexOf(NAMEMARK) >= 0 && /192\.168\.20\.50/.test(devText),
			'LuCI Devices: the phone on the open network, its name shown as text');
		ok(/2\.4 GHz/.test(devText) && /fair \(-64 dBm\)/.test(devText) && /1 h 02 min/.test(devText), 'LuCI Devices: band, signal and time connected');
		ok(/↓ 3 MB/.test(devText) && /↑ 400 KB/.test(devText) && /until \d\d:\d\d/.test(devText), 'LuCI Devices: data today, and until when its Connect lasts (Emergency mode)');
		ok(/Left/.test(devText) && /↓ 1 MB/.test(devText) && /↑ 0 KB/.test(devText), 'LuCI Devices: a device that left is listed with today\'s use (nothing sent: 0 KB)');
		ok(!(await page.evaluate(function() { return window.__x; })), 'LuCI Devices: the name\'s markup does not run');
		await page.screenshot({ path: path.join(SHOTS, 'luci-devices.png'), fullPage: true });
		await page.goto(WEB + '/cgi-bin/luci/admin/services/commshub/overview');
		await page.waitForSelector('text="The hub is on."', { timeout: 15000 });

		router('uci set commshub.main.ssid=\'' + MARKUP + '\' && uci commit commshub && COMMSHUB_NO_RELOAD=1 commshub apply');
		await page.reload();
		await page.waitForSelector('text="The hub is on."', { timeout: 15000 });
		ok((await page.textContent('.cbi-section')).indexOf(MARKUP) >= 0, 'LuCI Overview: a network name with markup is shown as text');
		ok(!(await page.evaluate(function() { return window.__x; })), 'LuCI Overview: the markup does not run');

		await page.goto(WEB + '/cgi-bin/luci/admin/services/commshub/settings');
		var ssidSel = '[id="widget.cbid.commshub.main.ssid"]', ipSel = '[id="widget.cbid.commshub.main.ipaddr"]';
		await page.waitForSelector(ssidSel, { timeout: 15000 });
		await page.fill(ipSel, '8.8.8.1');
		await page.locator(ipSel).blur();
		/* LuCI marks the field and shows the reason as its tooltip. */
		await page.waitForSelector(ipSel + '.cbi-input-invalid', { timeout: 5000 });
		var tip = await page.evaluate(function(sel) {
			var el = document.querySelector(sel), box = el.closest('.cbi-value');
			return (box && box.querySelector('[data-tooltip]') || el).getAttribute('data-tooltip') || box.textContent;
		}, ipSel);
		ok(/private address ending in \.1/.test(tip || ''), 'LuCI Settings: a public address is refused, with a reason');
		await page.fill(ipSel, '192.168.20.1');
		await page.fill(ssidSel, 'Joe\'s "Wi-Fi"');
		/* "Save" only stages the change in the session; "Save & Apply"
		 * commits it, then the page must stay open until LuCI confirms:
		 * leave earlier and rpcd rolls the change back about 90 s later. */
		await page.click('.cbi-page-actions .cbi-button-apply');
		await page.waitForSelector('text=Configuration changes applied', { timeout: 120000 });
		ok(router('uci -q get commshub.main.ssid').replace(/\n$/, '') === 'Joe\'s "Wi-Fi"', 'LuCI Settings: saves a network name with quotes exactly');
		router('COMMSHUB_NO_RELOAD=1 commshub apply');
		ok(router('uci -q get wireless.commshub5g.ssid').replace(/\n$/, '') === 'Joe\'s "Wi-Fi"', 'the new name reaches the open network');
		await page.screenshot({ path: path.join(SHOTS, 'luci-settings.png'), fullPage: true });

		/* ---------------------------------------------- GL panel stand-in */
		await page.goto(WEB + '/gl/panel.html');
		var frame = null;
		for (i = 0; i < 50 && !frame; i++) {
			frame = page.frames().find(function(f) { return f !== page.mainFrame(); });
			await sleep(200);
		}
		ok(!!frame, 'GL panel: the view file shows the app in a frame');
		ok(await page.textContent('#menu-label') === 'Comms Hub', 'GL panel: the menu label comes from the i18n file');
		await frame.waitForSelector('text="The hub is on."', { timeout: 15000 });
		ok(await frame.isVisible('text=Joe\'s "Wi-Fi"'), 'GL panel: the Overview runs inside the panel and shows the network');
		await page.screenshot({ path: path.join(SHOTS, 'gl-on.png'), fullPage: true });
		await frame.waitForSelector('#commshub-bulletins >> text=Water at the fairgrounds', { timeout: 15000 });
		await frame.click('button[data-bulletin]');
		ok(await waitFor(function() { return router('cat /etc/commshub/bulletins 2>/dev/null || true').indexOf('fairgrounds') < 0; }, 10000), 'GL panel: a bulletin can be removed');
		await frame.click('button[data-page=devices]');
		await frame.waitForSelector('#commshub-devices-table', { timeout: 15000 });
		var glDev = await frame.textContent('#commshub-devices-section');
		ok(/1 device on the open network now/.test(glDev) && /2\.4 GHz/.test(glDev) && /↓ 3 MB/.test(glDev), 'GL panel: the Devices tab lists the phone with its data today');
		await page.screenshot({ path: path.join(SHOTS, 'gl-devices.png'), fullPage: true });
		await frame.click('button[data-page=overview]');
		await frame.waitForSelector('text="Emergency mode is on."', { timeout: 15000 });
		await frame.waitForSelector('text="Emergency mode is on."', { timeout: 15000 });
		await frame.click('#commshub-emergency');
		await frame.waitForSelector('text=Switch Emergency mode off?', { timeout: 5000 });
		await frame.click('#app-modal button:has-text("Switch off")');
		await frame.waitForSelector('#commshub-emergency-section >> text=Off: the open network has no internet', { timeout: 30000 });
		ok(router('uci -q get commshub.main.mode').trim() === 'prepared', 'GL panel: Emergency mode switches off');
		await frame.click('#commshub-switch');
		await frame.waitForSelector('text=Switch the hub off?', { timeout: 5000 });
		await frame.click('#app-modal button:has-text("Switch off")');
		await frame.waitForSelector('text="The hub is off."', { timeout: 30000 });
		ok(await waitFor(function() { return router(SNAP) === before; }, 10000), 'GL panel: Switch off puts network, Wi-Fi, DHCP and firewall back byte for byte');
		ok(router('grep -c "commshub off" /tmp/gl-rpc-spawn.log').trim() === '1', 'GL panel: the switch ran the backend without a shell');

		await frame.click('button[data-archive="ready.gov_en_all"]');
		await frame.waitForSelector('text=Remove Ready.gov (English)?', { timeout: 5000 });
		await frame.click('#app-modal button:has-text("Remove")');
		ok(await waitFor(function() { return router('ls /mnt/usb/commshub/library/').indexOf('ready.gov_en_all.zim') < 0; }, 10000), 'GL panel: Remove deletes the archive from the drive');
		await frame.waitForSelector('#commshub-library >> text=Not downloaded', { timeout: 15000 });
		ok(true, 'GL panel: the library section shows it as not downloaded');
		await frame.click('button[data-page=settings]');
		await frame.waitForSelector('#app-f-ssid', { timeout: 15000 });
		await frame.fill('#app-f-ipaddr', '192.168.20.7');
		await frame.click('button[type=submit]');
		await frame.waitForSelector('text=A private address ending in .1', { timeout: 5000 });
		ok(router('uci -q get commshub.main.ipaddr').trim() === '192.168.20.1', 'GL panel Settings: a bad address is refused and nothing is saved');
		/* The module checks too: skip the page's own check. */
		var direct = await frame.evaluate(function() {
			return window.parent.$request('call', [ 'sid', 'commshub', 'set_config', { values: { ipaddr: '8.8.8.1' } } ], { ignoreCoreErrTips: true })
				.then(function() { return 'saved'; }, function(e) { return e.type + ':' + e.message; });
		});
		ok(direct === 'api:invalid value' && router('uci -q get commshub.main.ipaddr').trim() === '192.168.20.1', 'GL panel module: refuses a bad address sent directly');
		await frame.fill('#app-f-ipaddr', '10.44.0.1');
		await frame.fill('#app-f-ssid', 'Maple Street, #4');
		await frame.fill('#app-f-welcome_operator', 'the Garcias ' + MARKUP);
		await frame.uncheck('#app-f-radio_2g');
		await frame.click('button[type=submit]');
		await frame.waitForSelector('text=Settings saved', { timeout: 15000 });
		ok(router('uci -q get commshub.main.ssid').replace(/\n$/, '') === 'Maple Street, #4' && router('uci -q get commshub.main.ipaddr').trim() === '10.44.0.1' &&
			router('uci -q get commshub.main.radio_2g').trim() === '0', 'GL panel Settings: saves a name with a comma, an address and a band');
		ok(router('uci -q get commshub.main.welcome_operator').replace(/\n$/, '') === 'the Garcias ' + MARKUP, 'GL panel Settings: saves the welcome page line with markup as typed');
		router('commshub page');
		ok(router('cat /var/run/commshub/www/index.html').indexOf('the Garcias &lt;img src=x onerror=window.__x=1&gt;') >= 0, 'the welcome page shows that line as text');
		await page.screenshot({ path: path.join(SHOTS, 'gl-settings.png'), fullPage: true });

		await page.goto(WEB + '/gl/panel.html?theme=dark');
		frame = null;
		for (i = 0; i < 50 && !frame; i++) { frame = page.frames().find(function(f) { return f !== page.mainFrame(); }); await sleep(200); }
		await frame.waitForSelector('text="The hub is off."', { timeout: 15000 });
		await page.screenshot({ path: path.join(SHOTS, 'gl-off-dark.png'), fullPage: true });

		ok(problems.length === 0, 'no script errors' + (problems.length ? ': ' + problems.join(' | ') : ''));
	} catch (e) {
		ok(false, 'the test ran to the end: ' + (e.stack || e));
	} finally {
		if (browser) await browser.close();
		if (process.env.APP_KEEP) console.log('container left running: ' + WEB + ' (root / ' + ROOT_PW + '); remove with: docker rm -f ' + NAME);
		else {
			try { docker([ 'rm', '-f', NAME ]); } catch (e) { /* gone */ }
			try { docker([ 'volume', 'rm', '-f', NAME + '-usb' ]); } catch (e) { /* gone */ }
		}
	}
	console.log(fail ? '\n' + fail + ' check(s) failed' : '\nall checks passed');
	process.exit(fail ? 1 : 0);
})();
