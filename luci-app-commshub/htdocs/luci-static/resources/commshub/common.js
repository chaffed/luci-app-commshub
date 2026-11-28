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
var callSwitch = rpc.declare({ object: 'luci.commshub', method: 'switch', params: [ 'on' ], expect: { '': {} } });
var callEmergency = rpc.declare({ object: 'luci.commshub', method: 'emergency', params: [ 'on' ], expect: { '': {} } });
var callAllowName = rpc.declare({ object: 'luci.commshub', method: 'allow_name', params: [ 'name' ], expect: { '': {} } });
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
	callSwitch: callSwitch,
	callEmergency: callEmergency,
	callAllowName: callAllowName,
	isDomain: function(d) { return DOMAIN.test(String(d || '')); },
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
