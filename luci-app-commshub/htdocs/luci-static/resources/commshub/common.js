'use strict';
'require baseclass';
'require rpc';

/*
 * Comms Hub - what the LuCI views and the GL.iNet panel page share.
 * The calls go to the rpcd object luci.commshub in LuCI; in the GL panel,
 * gl.js stands in for 'rpc' and sends them to the panel's Lua module.
 *
 * schema() is every setting, once: LuCI's settings.js and the GL panel's
 * form (gl.js) are both drawn from it. A new setting also needs FIELDS in
 * /usr/lib/oui-httpd/rpc/commshub, a default in /etc/config/commshub and
 * load_config in the backend; tests/settings.test.js checks.
 *
 * Strings passed to .format(): LuCI's String.prototype.format reads a "%"
 * followed by a space or one of "b c o q t m u x X j" as a conversion, so
 * write a literal percent sign as "%%".
 * SPDX-License-Identifier: MIT
 */

var callStatus = rpc.declare({ object: 'luci.commshub', method: 'status', expect: { '': {} } });
var callDevices = rpc.declare({ object: 'luci.commshub', method: 'devices', expect: { '': {} } });
var callSwitch = rpc.declare({ object: 'luci.commshub', method: 'switch', params: [ 'on' ], expect: { '': {} } });
var callEmergency = rpc.declare({ object: 'luci.commshub', method: 'emergency', params: [ 'on' ], expect: { '': {} } });
var callAllowName = rpc.declare({ object: 'luci.commshub', method: 'allow_name', params: [ 'name' ], expect: { '': {} } });
var callSocial = rpc.declare({ object: 'luci.commshub', method: 'social', params: [ 'open', 'minutes' ], expect: { '': {} } });
var callLiftStrict = rpc.declare({ object: 'luci.commshub', method: 'lift_strict', expect: { '': {} } });
var callRefreshInfo = rpc.declare({ object: 'luci.commshub', method: 'refresh_info', expect: { '': {} } });
var callPostBulletin = rpc.declare({ object: 'luci.commshub', method: 'post_bulletin', params: [ 'source', 'text' ], expect: { '': {} } });
var callRemoveBulletin = rpc.declare({ object: 'luci.commshub', method: 'remove_bulletin', params: [ 'id' ], expect: { '': {} } });
var callInstallReader = rpc.declare({ object: 'luci.commshub', method: 'install_reader', expect: { '': {} } });
var callFetchArchive = rpc.declare({ object: 'luci.commshub', method: 'fetch_archive', params: [ 'name' ], expect: { '': {} } });
var callRemoveArchive = rpc.declare({ object: 'luci.commshub', method: 'remove_archive', params: [ 'name' ], expect: { '': {} } });

/* Why a library download failed, in words. */
var LIBRARY_REASONS = {
	no_drive: _('No USB drive is plugged in (or it is not mounted). The library lives on a USB drive.'),
	not_writable: _('The USB drive cannot be written to (read-only, or full).'),
	unsupported: _('Kiwix has no reader for this router\'s processor.'),
	download: _('The download did not finish (no internet, or the server did not answer). Try again: it carries on where it stopped.'),
	checksum: _('The download did not match its checksum, so it was deleted. Try again.'),
	unpack: _('The reader\'s package could not be unpacked.'),
	catalog: _('Kiwix\'s catalog did not answer, or does not list this archive right now.'),
	no_space: _('Not enough free space on the USB drive (the archive and 200 MB to spare).'),
	unknown: _('That archive is not one the page offers.')
};
function libraryReason(r) { return LIBRARY_REASONS[r] || _('Something went wrong (%s).').format(r); }

function size(bytes) {
	var b = +bytes || 0;
	if (b <= 0) return _('0 KB');
	if (b >= 1e9) return _('%.1f GB').format(b / 1e9);
	if (b >= 1e6) return _('%d MB').format(Math.round(b / 1e6));
	return _('%d KB').format(Math.max(1, Math.round(b / 1e3)));
}

var CHANGES_WIFI = _('While the hub is on, saving this restarts all Wi-Fi on the router (about a minute).');

function schema() {
	return [
		{ key: 'ssid', type: 'text', kind: 'ssid', def: 'Hey Neighbor', label: _('Network name'),
		  desc: _('What neighbors see in their Wi-Fi list. Open: no password.') + ' ' + CHANGES_WIFI },
		{ key: 'ipaddr', type: 'text', kind: 'ipaddr', def: '192.168.20.1', label: _('Router address on the open network'),
		  desc: _('The hub\'s address; devices get one from the same range (…10 to …249). It must not be a range another network on this router uses.') },
		{ key: 'radio_2g', type: 'flag', def: '1', label: _('Broadcast on 2.4 GHz'),
		  desc: _('Reaches farther and through walls; every phone has it.') },
		{ key: 'radio_5g', type: 'flag', def: '1', label: _('Broadcast on 5 GHz'),
		  desc: _('Faster at short range. (6 GHz can\'t carry an open network.)') },
		{ key: 'welcome_operator', type: 'text', kind: 'line', optional: true, def: '', label: _('Who runs this hub'),
		  placeholder: _('the Garcias at 14 Maple'), desc: _('Shown on the welcome page: "a neighborhood preparedness hub, run by …". Leave empty to leave it out.') },
		{ key: 'welcome_note', type: 'text', kind: 'line', optional: true, def: '', label: _('Note on the welcome page'),
		  placeholder: _('Knock at the blue door if you need a hand.'), desc: _('One short line.') },
		{ key: 'tier_mail', type: 'flag', def: '1', label: _('Emergency mode: allow mail apps'),
		  desc: _('Gmail, Outlook, Yahoo and iCloud mail in mail apps. Texting, Wi-Fi calling, messaging apps and official sites are always allowed.') },
		{ key: 'cap_down_kbps', type: 'text', kind: 'kbps', def: '256', label: _('Speed cap per device: download (kbit/s)'),
		  desc: _('Enough for a Wi-Fi call or email, too slow for video. Applies only to the internet, not to the hub\'s pages or library.') },
		{ key: 'cap_up_kbps', type: 'text', kind: 'kbps', def: '128', label: _('Speed cap per device: upload (kbit/s)') },
		{ key: 'budget_mb', type: 'text', kind: 'mb', def: '3000', label: _('Daily data budget (MB)'),
		  desc: _('What Hey Neighbor\'s devices may use in a day (your own devices are not counted). Social media closes at half of it; when it is used up, the strict caps apply until midnight. 0: no budget. A 100 GB/month plan allows about 3,300 MB a day.') },
		{ key: 'strict_down_kbps', type: 'text', kind: 'kbps', def: '64', label: _('Strict cap: download (kbit/s)'),
		  desc: _('Per device, once the day\'s budget is used up: texts still go through.') },
		{ key: 'strict_up_kbps', type: 'text', kind: 'kbps', def: '32', label: _('Strict cap: upload (kbit/s)') },
		{ key: 'social_minutes', type: 'text', kind: 'minutes', def: '30', label: _('Social media window (minutes)'),
		  desc: _('How long Facebook, Messenger and X stay open when you open a window in Emergency mode (5 to 180).') },
		{ key: 'social_kbps', type: 'text', kind: 'kbps', def: '256', label: _('Social media cap per device (kbit/s)'),
		  desc: _('Facebook needs about 256 kbit/s to load at all: below that its app and site give up before showing anything. Video stalls either way.') },
		{ key: 'nws_zone', type: 'text', kind: 'nwszone', optional: true, def: '', label: _('News page: weather alerts for'),
		  placeholder: 'ORC039', desc: _('A US National Weather Service county or zone code; ORC039 is Lane County, Oregon (codes are listed at alerts.weather.gov). Leave empty to leave alerts out.') },
		{ key: 'nws_grid', type: 'text', kind: 'nwsgrid', optional: true, def: '', label: _('News page: forecast for'),
		  placeholder: 'PQR/85,39', desc: _('A National Weather Service grid point (office/x,y, from api.weather.gov/points/LAT,LON); PQR/85,39 is Eugene. Leave empty to leave the forecast out.') },
		{ key: 'info_contact', type: 'text', kind: 'email', optional: true, def: '', label: _('Contact for the weather service'),
		  placeholder: 'you@example.com', desc: _('Optional. The National Weather Service asks apps to say who they are; this is sent only to api.weather.gov, so they can reach you if the hub misbehaves.') },
		{ key: 'incidents_box', type: 'text', kind: 'bbox', optional: true, def: '', label: _('News page: Oregon incidents in'),
		  placeholder: '-124.25,43.40,-121.75,44.30', desc: _('West,south,east,north in degrees, for evacuations, shelters, fires and road incidents from the public feeds behind Oregon Emergency Management\'s Public RAPTOR map. The example covers Lane County. Leave empty to leave them out.') },
		{ key: 'allow_extra', type: 'text', kind: 'domains', optional: true, def: '', label: _('Emergency mode: also allow'),
		  placeholder: _('county.example.gov utility.example.com'), desc: _('More names, separated by spaces (each also allows its subdomains). The Overview lists names phones asked for that were refused, with a button to allow each.') }
	];
}

var DOMAIN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/* The checks the panel module and the backend make too. */
var KINDS = {
	ssid: function(v) {
		var bytes = unescape(encodeURIComponent(v)).length;
		if (bytes > 32) return _('At most 32 bytes (Wi-Fi\'s limit); accents and emoji take more than one.');
		if (/[\x00-\x1f\x7f]/.test(v)) return _('No control characters.');
		return true;
	},
	line: function(v) {
		if (unescape(encodeURIComponent(v)).length > 300) return _('Too long: keep it to a short line (300 bytes; accented letters and emoji take more than one).');
		if (/[\x00-\x1f\x7f]/.test(v)) return _('No control characters.');
		return true;
	},
	domains: function(v) {
		if (unescape(encodeURIComponent(v)).length > 2000) return _('Too long.');
		var bad = v.trim().split(/\s+/).filter(function(d) { return d && !DOMAIN.test(d.toLowerCase()); });
		return bad.length ? _('Not a name: %s').format(bad.join(' ')) : true;
	},
	minutes: function(v) { return /^[1-9][0-9]{0,2}$/.test(v) && +v >= 5 && +v <= 180 ? true : _('A whole number of minutes from 5 to 180.'); },
	kbps: function(v) { return /^[1-9][0-9]{0,6}$/.test(v) && +v >= 16 && +v <= 100000 ? true : _('A whole number from 16 to 100000.'); },
	mb: function(v) { return /^(0|[1-9][0-9]{0,6})$/.test(v) && +v <= 1000000 ? true : _('A whole number of MB (0 for no budget).'); },
	nwszone: function(v) { return /^[A-Z]{2}[CZ][0-9]{3}$/.test(v) ? true : _('A code like ORC039 (state, C or Z, three digits).'); },
	nwsgrid: function(v) { return /^[A-Z]{3}\/[0-9]{1,3},[0-9]{1,3}$/.test(v) ? true : _('Like PQR/85,39 (office/x,y).'); },
	email: function(v) { return /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,24}$/.test(v) ? true : _('An email address.'); },
	bbox: function(v) {
		var n = v.replace(/\s/g, '').split(',');
		var msg = _('Four numbers: west,south,east,north (west < east, south < north).');
		if (n.length !== 4 || !n.every(function(x) { return /^-?[0-9]+(\.[0-9]+)?$/.test(x); })) return msg;
		n = n.map(Number);
		return n[0] >= -180 && n[2] <= 180 && n[0] < n[2] && n[1] >= -90 && n[3] <= 90 && n[1] < n[3] ? true : msg;
	},
	ipaddr: function(v) {
		var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v);
		var msg = _('A private address ending in .1, such as 192.168.20.1 or 10.20.0.1.');
		if (!m || +m[2] > 255 || +m[3] > 255 || +m[4] !== 1) return msg;
		var a = +m[1], b = +m[2];
		return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ? true : msg;
	}
};

function checkValue(f, v) {
	v = String(v == null ? '' : v);
	if (f.type === 'flag') return true;
	if (v.trim() === '') return f.optional ? true : _('This cannot be empty.');
	return KINDS[f.kind] ? KINDS[f.kind](f.kind === 'ssid' ? v : v.trim()) : true;
}

/* Why switching on failed, in words. */
function reasonText(r) {
	r = String(r || '');
	if (r.indexOf('ip_in_use:') === 0)
		return _('The address range is already used by the router\'s "%s" network. Pick another range in Settings.').format(r.substring(10));
	var known = {
		bad_ipaddr: _('The router address in Settings is not a private address ending in .1.'),
		no_radio: _('No Wi-Fi radio to use: turn on 2.4 GHz or 5 GHz in Settings (and in the router\'s Wi-Fi settings).'),
		commit: _('The router\'s settings could not be saved.'),
		no_nftset: _('Emergency mode needs the full version of the router\'s DNS server (dnsmasq-full); the hub stays in Prepared mode.')
	};
	return known[r] || _('Something went wrong (%s).').format(r);
}

function bands(list) {
	var names = { '2g': _('2.4 GHz'), '5g': _('5 GHz') };
	return (list || []).map(function(b) { return names[b] || b; }).join(_(' and '));
}

/* "2026-10" (an archive's date) -> "Oct 2026" in the browser's language. */
function month(ym) {
	var m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
	if (!m) return ym || '?';
	return new Date(+m[1], +m[2] - 1, 15).toLocaleDateString(undefined, { year: 'numeric', month: 'short' });
}

function when(ts) {
	var d = new Date(+ts * 1000);
	return !ts || isNaN(d) ? '' : d.toLocaleString();
}

return baseclass.extend({
	callStatus: callStatus,
	callDevices: callDevices,
	callSwitch: callSwitch,
	callEmergency: callEmergency,
	callAllowName: callAllowName,
	isDomain: function(d) { return DOMAIN.test(String(d || '')); },
	callLiftStrict: callLiftStrict,
	callSocial: callSocial,
	callRefreshInfo: callRefreshInfo,
	callPostBulletin: callPostBulletin,
	callRemoveBulletin: callRemoveBulletin,
	callInstallReader: callInstallReader,
	callFetchArchive: callFetchArchive,
	callRemoveArchive: callRemoveArchive,
	libraryReason: libraryReason,
	size: size,
	month: month,
	schema: schema,
	checkValue: checkValue,
	reasonText: reasonText,
	bands: bands,
	when: when
});
