'use strict';
'require view';
'require poll';
'require commshub.common as app';

/*
 * Comms Hub - Devices: who is on the open network now, and how much data
 * each device used today. Look only: nothing here changes anything.
 * Also runs inside the GL.iNet admin panel (gl.js provides stand-ins for
 * view, poll, E, _ and the rpc calls), so use only those LuCI APIs here.
 *
 * Text from the router (device names) is always passed as an array
 * child, [ text ]: a bare string would be set as HTML.
 * SPDX-License-Identifier: MIT
 */

var BANDS = { '2g': '2.4 GHz', '5g': '5 GHz' };

/* How long, in words: "45 s", "12 min", "3 h 05 min". */
function duration(s) {
	s = +s || 0;
	if (s < 60) return _('%d s').format(s);
	if (s < 3600) return _('%d min').format(Math.floor(s / 60));
	return _('%d h %02d min').format(Math.floor(s / 3600), Math.floor(s % 3600 / 60));
}

/* A speed from bytes per second. */
function speed(bps) {
	var k = bps * 8 / 1000;
	if (k >= 1000) return _('%.1f Mbit/s').format(k / 1000);
	return _('%d kbit/s').format(Math.round(k));
}

function signal(dbm) {
	if (dbm == null) return '';
	var word = dbm >= -60 ? _('good') : dbm >= -70 ? _('fair') : _('weak');
	return _('%s (%d dBm)').format(word, dbm);
}

function hhmm(t) {
	var d = new Date(t * 1000);
	return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
}

return view.extend({
	load: function() {
		return app.callDevices();
	},

	/* The speed now: the counters' growth since the last reading. */
	rates: function(prev, cur) {
		var out = {}, dt = (+cur.now || 0) - (prev ? +prev.now || 0 : 0);
		if (!prev || dt <= 0) return out;
		var before = {};
		(prev.devices || []).forEach(function(d) { if (d.ip) before[d.ip] = d; });
		(cur.devices || []).forEach(function(d) {
			var b = before[d.ip];
			if (!d.ip || !b || d.down_total == null || b.down_total == null) return;
			var dn = d.down_total - b.down_total, up = d.up_total - b.up_total;
			if (dn >= 0 && up >= 0) out[d.ip] = { down: dn / dt, up: up / dt };
		});
		return out;
	},

	renderTable: function(st, rates) {
		var list = st.devices || [], emergency = st.mode === 'emergency', rows = [];
		var online = list.filter(function(d) { return d.online; }).length;

		if (!st.on)
			return E('div', { 'class': 'cbi-section', 'id': 'commshub-devices-section' }, [
				E('p', {}, [ _('The hub is off, so no devices are on its network.') ]) ]);

		rows.push(E('p', { 'id': 'commshub-devices-count' }, [ online === 1 ? _('1 device on the open network now.') : _('%d devices on the open network now.').format(online) ]));
		rows.push(E('p', { 'class': 'commshub-hint' }, [ emergency
			? _('Data is what each device sent and received through the hub since midnight. Speed now updates every 5 seconds.')
			: _('Prepared mode: there is no internet on the hub, so devices use no data here. The welcome page and the library on the hub are not counted.') ]));

		if (!list.length) return E('div', { 'class': 'cbi-section', 'id': 'commshub-devices-section' }, rows);

		var head = [ _('Device'), _('Wi-Fi'), _('Connected for'), _('Data today'), _('Speed now') ];
		if (emergency) head.push(_('Connect'));
		rows.push(E('table', { 'class': 'table', 'id': 'commshub-devices-table' }, [
			E('tr', { 'class': 'tr table-titles' }, head.map(function(h) { return E('th', { 'class': 'th' }, [ h ]); }))
		].concat(list.map(function(d) {
			var r = rates[d.ip], cells = [
				E('td', { 'class': 'td', 'data-title': head[0] }, [ E('strong', {}, [ d.name || _('Unnamed device') ]), E('br'), E('small', {}, [ d.ip || _('no address yet') ]) ]),
				E('td', { 'class': 'td', 'data-title': head[1] }, d.online
					? [ BANDS[d.band] || d.band || '', E('br'), E('small', {}, [ signal(d.signal) ]) ]
					: [ E('em', {}, [ _('Left') ]) ]),
				E('td', { 'class': 'td', 'data-title': head[2] }, [ d.online && d.seconds != null ? duration(d.seconds) : '' ]),
				E('td', { 'class': 'td', 'data-title': head[3] }, [ _('↓ %s').format(app.size(d.down)), E('br'), _('↑ %s').format(app.size(d.up)) ]),
				E('td', { 'class': 'td', 'data-title': head[4] }, d.online && r ? [ _('↓ %s').format(speed(r.down)), E('br'), _('↑ %s').format(speed(r.up)) ] : [ d.online ? '…' : '' ])
			];
			if (emergency)
				cells.push(E('td', { 'class': 'td', 'data-title': head[5] }, [ d.until ? _('until %s').format(hhmm(d.until)) : d.online ? _('not yet') : '' ]));
			return E('tr', { 'class': 'tr', 'data-ip': d.ip || '' }, cells);
		}))));
		return E('div', { 'class': 'cbi-section', 'id': 'commshub-devices-section' }, rows);
	},

	render: function(st) {
		var self = this, box = E('div', {}), prev = null;
		var draw = function(s) {
			s = s || {};
			box.replaceChildren(self.renderTable(s, self.rates(prev, s)));
			prev = s;
		};
		draw(st);
		poll.add(function() { return app.callDevices().then(draw).catch(function() {}); }, 5);
		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, [ _('Devices') ]),
			E('p', { 'class': 'cbi-map-descr' }, [ _('Devices on the hub\'s open network. Names come from the devices themselves; MAC addresses are not shown (phones make up a new one for each network).') ]),
			box
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
