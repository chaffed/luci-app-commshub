'use strict';
'require view';
'require poll';
'require ui';
'require commshub.common as app';

/*
 * Comms Hub - Overview: on or off, the switch, and what the open network
 * is doing. Also runs inside the GL.iNet admin panel (gl.js provides
 * stand-ins for view, poll, ui, E, _ and the rpc calls), so use only those
 * LuCI APIs here, or add a stand-in for any new one.
 *
 * E(tag, attrs, 'text') assigns a bare string with innerHTML: text that
 * comes from the router (the network name) is always passed as an array
 * child, [ text ].
 * SPDX-License-Identifier: MIT
 */

return view.extend({
	load: function() {
		return app.callStatus();
	},

	renderStatus: function(st) {
		var rows = [], devices;
		if (st.busy) {
			rows.push(E('p', { 'class': 'commshub-state' }, [ E('strong', {}, [ st.enabled ? _('Switching on…') : _('Switching off…') ]) ]),
				E('p', {}, [ _('Wi-Fi on the router restarts while this happens. If this page stops answering, wait a minute or two; it carries on by itself.') ]));
		} else if (st.on) {
			devices = st.stations != null ? st.stations : st.leases;
			rows.push(E('p', { 'class': 'commshub-state' }, [ E('strong', {}, [ _('The hub is on.') ]) ]),
				E('p', {}, [ _('Open network: '), E('strong', {}, [ st.ssid ]), ' ', _('on %s, addresses %s.').format(app.bands(st.radios), st.network) ]),
				E('p', {}, [ devices === 1 ? _('1 device connected.') : _('%d devices connected.').format(devices || 0) ]),
				E('p', {}, [ st.mode === 'emergency' ? _('Emergency mode: neighbors who tap Connect get texting, Wi-Fi calling and email.')
					: _('Prepared mode: no internet on this network. Neighbors who join see the welcome page, and their phones keep using cellular for data.') ]),
				st.web
					? E('p', {}, [ _('Welcome page: shown when someone joins, or at %s. Preview it from your home network: ').format(st.hub_name),
						E('a', { 'href': 'http://%s:%d/'.format(st.lan_ip, st.web_port), 'target': '_blank', 'rel': 'noopener' }, [ 'http://%s:%d/'.format(st.lan_ip, st.web_port) ]) ])
					: E('p', { 'class': 'commshub-problem' }, [ _('The welcome page is not being served yet (it starts within a minute of switching on).') ]));
			if (st.since) rows.push(E('p', { 'class': 'commshub-hint' }, [ _('On since %s.').format(app.when(st.since)) ]));
			if (st.accel_paused)
				rows.push(E('p', { 'class': 'commshub-hint' }, [ _('Hardware acceleration is paused while the hub is on, so the router counts and limits every connection. Your home network\'s top speed is lower until the hub is off (speed tests show it).') ]));
		} else {
			rows.push(E('p', { 'class': 'commshub-state' }, [ E('strong', {}, [ _('The hub is off.') ]) ]),
				E('p', {}, [ _('Switching on adds an open Wi-Fi network, %s, for neighbors. Your home network and its settings stay as they are, and switching off removes everything the hub added.').format('"' + st.ssid + '"') ]));
		}
		if (st.problem && !st.busy && st.enabled)
			rows.push(E('p', { 'class': 'commshub-problem' }, [ (st.on ? _('The new settings could not be applied; the hub keeps the ones before: %s')
				: _('The hub could not be switched on: %s')).format(app.reasonText(st.problem)) ]));
		return E('div', {}, rows);
	},

	/* Emergency mode: filtered internet for devices that tap Connect. */
	renderEmergency: function(st, refresh) {
		var self = this, rows = [], on = st.mode === 'emergency';
		if (!st.on) return E('div', {});
		rows.push(E('h3', {}, [ _('Emergency mode') ]));
		if (on) {
			rows.push(E('p', { 'class': 'commshub-state' }, [ E('strong', {}, [ _('Emergency mode is on.') ]) ]),
				E('p', {}, [ _('Neighbors who tap Connect on the welcome page can text, call over Wi-Fi, use messaging apps and email through this router\'s internet for 12 hours. Everything else is blocked.') ]),
				E('p', {}, [ st.connected === 1 ? _('1 device connected.') : _('%d devices connected.').format(st.connected || 0), ' ',
					_('%d allowed addresses in use.').format(st.allowed_addresses || 0) ]));
			var refused = (st.refused || []).filter(function(r) { return app.isDomain(r.name); });
			if (refused.length) {
				rows.push(E('p', {}, [ _('Names phones asked for that were refused. Allow one only if it is something neighbors need (a carrier, a messaging app, an official site):') ]),
					E('table', { 'class': 'table', 'id': 'commshub-refused' }, refused.slice(0, 12).map(function(r) {
						return E('tr', { 'class': 'tr' }, [
							E('td', { 'class': 'td' }, [ E('code', {}, [ r.name ]) ]),
							E('td', { 'class': 'td' }, [ r.count === 1 ? _('once') : _('%d times').format(r.count) ]),
							E('td', { 'class': 'td' }, [ E('button', { 'class': 'cbi-button', 'data-allow': r.name, 'click': ui.createHandlerFn(self, function() {
								return app.callAllowName(r.name).then(refresh).catch(function(e) {
									ui.addNotification(null, E('p', {}, [ _('Not allowed: %s').format(String(e.message || e)) ]), 'warning');
								});
							}) }, [ _('Allow') ]) ])
						]);
					})));
			}
		} else {
			rows.push(E('p', {}, [ _('Off: the open network has no internet. Switch it on when cell service and home internet are down and this router has a way out (satellite, cellular, a working line). Neighbors then tap Connect to text, call and email. Wi-Fi does not restart.') ]));
		}
		rows.push(E('p', {}, [ E('button', { 'class': 'cbi-button ' + (on ? 'cbi-button-negative' : 'cbi-button-action'), 'id': 'commshub-emergency',
			'disabled': st.busy ? '' : null, 'click': function() {
				ui.showModal(on ? _('Switch Emergency mode off?') : _('Switch Emergency mode on?'), [
					E('p', {}, [ on ? _('Connected neighbors lose texting, calling and email through this hub. The welcome page and library stay.')
						: _('Neighbors who tap Connect can text, call over Wi-Fi and email through this router\'s internet; that counts against your data plan. Wi-Fi does not restart.') ]),
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, [ _('Cancel') ]), ' ',
						E('button', { 'class': 'cbi-button cbi-button-action', 'click': ui.createHandlerFn(self, function() {
							return app.callEmergency(!on).then(function() { ui.hideModal(); return refresh(); }).catch(function(e) {
								ui.hideModal();
								ui.addNotification(null, E('p', {}, [ _('Emergency mode was not switched: %s').format(String(e.message || e)) ]), 'warning');
							});
						}) }, [ on ? _('Switch off') : _('Switch on') ])
					])
				]);
			} }, [ on ? _('Switch Emergency mode off') : _('Switch Emergency mode on') ]) ]));
		return E('div', { 'class': 'cbi-section', 'id': 'commshub-emergency-section' }, rows);
	},

	/* The offline library: Kiwix archives on the USB drive. */
	renderLibrary: function(st, refresh) {
		var self = this, lib = st.library || {}, rows = [], busy = !!lib.job;
		var act = function(call, args, confirmText, button) {
			var go = function() {
				return call.apply(null, args).then(function(r) {
					ui.hideModal();
					if (r && r.busy) ui.addNotification(null, E('p', {}, [ _('Another library download is still running.') ]), 'warning');
					return refresh();
				}).catch(function(e) {
					ui.hideModal();
					ui.addNotification(null, E('p', {}, [ _('The library could not start that: %s').format(String(e.message || e)) ]), 'warning');
				});
			};
			if (!confirmText) return ui.createHandlerFn(self, go);
			return function() {
				ui.showModal(confirmText[0], [
					E('p', {}, [ confirmText[1] ]),
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, [ _('Cancel') ]), ' ',
						E('button', { 'class': 'cbi-button cbi-button-action', 'click': ui.createHandlerFn(self, go) }, [ button ])
					])
				]);
			};
		};

		rows.push(E('h3', {}, [ _('Offline library') ]));
		if (!lib.drive) {
			rows.push(E('p', {}, [ _('Plug in a USB drive to keep a library (a copy of ready.gov and more) that neighbors can read without internet.') ]));
			return E('div', { 'class': 'cbi-section', 'id': 'commshub-library' }, rows);
		}
		rows.push(E('p', { 'class': 'commshub-hint' }, [ _('On the USB drive at %s, %s free. Downloads use your home internet and are checked before use.').format(lib.drive, app.size((+lib.free_kb || 0) * 1024)) ]));

		if (lib.job) {
			var parts = String(lib.job).split(' '), what = parts[0] === 'reader' ? _('Installing the reader…') : '';
			if (parts[0] === 'fetch') {
				var a = (lib.archives || []).filter(function(x) { return x.name === parts[1]; })[0] || {}, total = +parts[2] || 0;
				what = total ? _('Downloading %s (%s): %s of %s…').format(a.title || parts[1], a.lang || '', app.size(lib.done_bytes), app.size(total))
					: _('Looking up %s…').format(a.title || parts[1]);
			}
			rows.push(E('p', {}, [ E('strong', {}, [ what ]) ]));
		} else if (lib.problem) {
			rows.push(E('p', { 'class': 'commshub-problem' }, [ app.libraryReason(lib.problem) ]));
		}

		if (!lib.reader)
			rows.push(E('p', {}, [ E('button', { 'class': 'cbi-button cbi-button-action', 'id': 'commshub-reader', 'disabled': busy ? '' : null,
				'click': act(app.callInstallReader, [], null) }, [ _('Install the reader (about 20 MB from kiwix.org)') ]) ]));

		rows.push(E('table', { 'class': 'table' }, (lib.archives || []).map(function(a) {
			var label = _('%s (%s)').format(a.title, a.lang);
			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, [ E('strong', {}, [ label ]) ]),
				E('td', { 'class': 'td' }, [ a.installed ? _('On the drive: %s, %s').format(app.month(a.date), app.size(a.size)) : _('Not downloaded') ]),
				E('td', { 'class': 'td' }, [ a.installed
					? E('button', { 'class': 'cbi-button cbi-button-negative', 'data-archive': a.name, 'disabled': busy ? '' : null,
						'click': act(app.callRemoveArchive, [ a.name ], [ _('Remove %s?').format(label), _('It is deleted from the USB drive. You can download it again later.') ], _('Remove')) }, [ _('Remove') ])
					: E('button', { 'class': 'cbi-button cbi-button-action', 'data-archive': a.name, 'disabled': busy ? '' : null,
						'click': act(app.callFetchArchive, [ a.name ], [ _('Download %s?').format(label),
							_('About %s from kiwix.org over your home internet, onto the USB drive. It is checked before use; an interrupted download carries on where it stopped.').format(app.size(a.approx)) ], _('Download')) },
						[ _('Download (about %s)').format(app.size(a.approx)) ]) ])
			]);
		})));

		var any = (lib.archives || []).some(function(a) { return a.installed; });
		if (lib.running)
			rows.push(E('p', {}, [ _('Neighbors can read it now, linked from the welcome page. Preview from your home network: '),
				E('a', { 'href': 'http://%s:%d/'.format(st.lan_ip, lib.port), 'target': '_blank', 'rel': 'noopener' }, [ 'http://%s:%d/'.format(st.lan_ip, lib.port) ]) ]));
		else if (any && lib.reader)
			rows.push(E('p', { 'class': 'commshub-hint' }, [ st.on ? _('Starting the library (within a minute)…') : _('The library is served while the hub is on.') ]));
		return E('div', { 'class': 'cbi-section', 'id': 'commshub-library' }, rows);
	},

	render: function(st) {
		var self = this, box = E('div', {}, [ this.renderStatus(st || {}) ]), btnBox = E('div', {}), libBox = E('div', {}), emBox = E('div', {});
		var current = st || {};

		var draw = function(s) {
			current = s || {};
			box.replaceChildren(self.renderStatus(current));
			btnBox.replaceChildren(self.renderButton(current, flip));
			libBox.replaceChildren(self.renderLibrary(current, refresh));
			emBox.replaceChildren(self.renderEmergency(current, refresh));
		};
		var refresh = function() { return app.callStatus().then(draw); };

		var flip = function() {
			var turnOn = !current.enabled;
			ui.showModal(turnOn ? _('Switch the hub on?') : _('Switch the hub off?'), [
				E('p', {}, [ turnOn
					? _('The router adds the open network and restarts all its Wi-Fi: your home Wi-Fi is gone for about a minute, then devices reconnect by themselves. Hardware acceleration is paused while the hub is on.')
					: _('The router removes the open network and restarts all its Wi-Fi: your home Wi-Fi is gone for about a minute. Neighbors connected to the hub lose it.') ]),
				E('div', { 'class': 'right' }, [
					E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, [ _('Cancel') ]), ' ',
					E('button', { 'class': 'cbi-button cbi-button-action', 'click': ui.createHandlerFn(self, function() {
						return app.callSwitch(turnOn).then(function() {
							ui.hideModal();
							current.busy = true; current.enabled = turnOn;
							draw(current);
							/* The answer may be lost while Wi-Fi restarts; keep asking. */
							window.setTimeout(function() { refresh().catch(function() {}); }, 3000);
						}).catch(function(e) {
							ui.hideModal();
							ui.addNotification(null, E('p', {}, [ _('The hub was not switched: %s').format(String(e.message || e)) ]), 'warning');
						});
					}) }, [ turnOn ? _('Switch on') : _('Switch off') ])
				])
			]);
		};

		btnBox.replaceChildren(this.renderButton(current, flip));
		libBox.replaceChildren(this.renderLibrary(current, refresh));
		emBox.replaceChildren(this.renderEmergency(current, refresh));
		poll.add(function() { return refresh().catch(function() {}); }, 5);

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, [ _('Comms Hub') ]),
			E('div', { 'class': 'cbi-section' }, [ box, btnBox ]),
			emBox,
			libBox
		]);
	},

	renderButton: function(st, flip) {
		return E('button', {
			'class': 'cbi-button ' + (st.enabled ? 'cbi-button-negative' : 'cbi-button-action'),
			'id': 'commshub-switch',
			'disabled': st.busy ? '' : null,
			'click': flip
		}, [ st.enabled ? _('Switch the hub off') : _('Switch the hub on') ]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
