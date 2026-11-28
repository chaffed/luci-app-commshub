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

	/* Social-media windows (Emergency mode). */
	renderSocial: function(st, refresh) {
		var self = this, so = st.social || {}, rows = [];
		if (!st.on || st.mode !== 'emergency') return E('div', {});
		var why = { budget: _('Half of today\'s data budget is used: social media stays closed until midnight (relay posts as bulletins instead).') };
		rows.push(E('h3', {}, [ _('Social media') ]));
		if (so.open) {
			rows.push(E('p', {}, [ E('strong', {}, [ _('Facebook, Messenger and X are open until %s.').format(new Date(so.until * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) ]), ' ',
				_('Each device is capped at %d kbit/s for them.').format(so.kbps) ]),
				E('p', {}, [ E('button', { 'class': 'cbi-button cbi-button-negative', 'id': 'commshub-social', 'click': ui.createHandlerFn(self, function() {
					return app.callSocial(false).then(refresh);
				}) }, [ _('Close now') ]) ]));
		} else {
			rows.push(E('p', {}, [ _('Closed. Relay official posts as bulletins first; open a short window when neighbors need to check on family or use Messenger. It closes by itself.') ]));
			if (so.why_not)
				rows.push(E('p', { 'class': 'commshub-problem' }, [ why[so.why_not] || so.why_not ]));
			else
				rows.push(E('p', {}, [ E('button', { 'class': 'cbi-button cbi-button-action', 'id': 'commshub-social', 'click': ui.createHandlerFn(self, function() {
					return app.callSocial(true, +so.minutes).then(function(r) {
						if (r && r.ok === false) throw new Error(why[r.reason] || r.reason || _('refused'));
						return refresh();
					}).catch(function(e) {
						ui.addNotification(null, E('p', {}, [ _('Not opened: %s').format(String(e.message || e)) ]), 'warning');
					});
				}) }, [ _('Open for %d minutes').format(so.minutes) ]) ]));
		}
		return E('div', { 'class': 'cbi-section', 'id': 'commshub-social-section' }, rows);
	},

	/* Data: today's use against the budget, the caps, the busiest devices. */
	renderData: function(st, refresh) {
		var self = this, u = st.usage || {}, rows = [];
		if (!st.on) return E('div', {});
		var used = (+u.down || 0) + (+u.up || 0), caps = u.caps || {};
		rows.push(E('h3', {}, [ _('Data') ]));
		rows.push(E('p', { 'id': 'commshub-used' }, [ u.budget_mb > 0
			? _('Today: %s of %s (%d%%).').format(app.size(used), app.size(u.budget_mb * 1e6), u.percent || 0)
			: _('Today: %s (no daily budget).').format(app.size(used)) ]));
		if (u.budget_mb > 0) {
			var pct = Math.min(100, u.percent || 0);
			rows.push(E('div', { 'class': 'commshub-bar', 'style': 'height:8px;background:rgba(127,127,127,.25);border-radius:4px;overflow:hidden;margin:4px 0 8px;max-width:420px' },
				[ E('div', { 'style': 'height:100%;width:' + pct + '%;background:' + (pct >= 100 ? 'var(--error,#c33)' : pct >= 50 ? 'var(--warning,#e90)' : 'var(--success,#2a7)') }) ]));
		}
		rows.push(E('p', {}, [ u.strict
			? E('strong', { 'class': 'commshub-problem' }, [ _('The budget is used up: strict caps (%d/%d kbit/s per device) until midnight.').format(caps.strict_down, caps.strict_up) ])
			: _('Each device: up to %d kbit/s down and %d kbit/s up.').format(caps.down, caps.up) ]));
		if (u.offload)
			rows.push(E('p', { 'class': 'commshub-problem' }, [ _('Flow offloading is on in the router\'s firewall settings: offloaded connections skip the caps and are not counted. Turn it off while the hub is in use.') ]));
		if (u.strict)
			rows.push(E('p', {}, [ E('button', { 'class': 'cbi-button', 'id': 'commshub-lift', 'click': ui.createHandlerFn(self, function() {
				return app.callLiftStrict().then(refresh);
			}) }, [ _('Lift the strict caps for today') ]) ]));
		else if (u.lifted)
			rows.push(E('p', { 'class': 'commshub-hint' }, [ _('Strict caps lifted for today; they apply again from midnight.') ]));
		if ((u.devices || []).length)
			rows.push(E('table', { 'class': 'table', 'id': 'commshub-devices' }, [
				E('tr', { 'class': 'tr table-titles' }, [ E('th', { 'class': 'th' }, [ _('Device') ]), E('th', { 'class': 'th' }, [ _('Down') ]), E('th', { 'class': 'th' }, [ _('Up') ]) ])
			].concat(u.devices.map(function(d) {
				return E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, [ d.name ? d.name + ' (' + d.ip + ')' : d.ip ]),
					E('td', { 'class': 'td' }, [ app.size(d.down) ]), E('td', { 'class': 'td' }, [ app.size(d.up) ])
				]);
			}))));
		if ((u.history || []).length)
			rows.push(E('p', { 'class': 'commshub-hint' }, [ _('Past days: ') + u.history.slice().reverse().map(function(h) {
				return '%s %s'.format(h.day, app.size((+h.down || 0) + (+h.up || 0)));
			}).join(', ') ]));
		return E('div', { 'class': 'cbi-section', 'id': 'commshub-data' }, rows);
	},

	/* The news page: bulletins, weather, incidents. */
	renderInfo: function(st, refresh) {
		var self = this, info = st.info || {}, rows = [];
		var names = { alerts: _('Weather alerts'), forecast: _('Forecast'), incidents: _('Evacuations, shelters, fires and roads') };
		var why = { unreachable: _('could not reach the source (no internet?)'), bad_answer: _('the source sent something unexpected') };
		rows.push(E('h3', {}, [ _('News page') ]));
		rows.push(E('p', { 'class': 'commshub-hint' }, [ st.on
			? _('Neighbors open it from the welcome page (or at %s/info.html). Sources are fetched only while this router has internet.').format(st.hub_name)
			: _('Shown on Hey Neighbor while the hub is on.') ]));
		var configured = (info.sources || []).filter(function(x) { return x.configured; });
		if (!configured.length)
			rows.push(E('p', {}, [ _('No weather or incident sources yet: set them in Settings.') ]));
		else
			rows.push(E('table', { 'class': 'table', 'id': 'commshub-sources' }, configured.map(function(x) {
				var problem = x.problem ? (x.problem.indexOf('partial:') === 0 ? _('some feeds did not answer: %s').format(x.problem.substring(8)) : (why[x.problem] || x.problem)) : '';
				return E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, [ E('strong', {}, [ names[x.name] || x.name ]) ]),
					E('td', { 'class': 'td' }, [ x.last_ok ? _('Updated %s').format(app.when(x.last_ok)) : _('Not fetched yet') ]),
					E('td', { 'class': 'td' }, [ problem ? E('span', { 'class': 'commshub-problem' }, [ _('Last try failed: %s').format(problem) ])
						: (x.last_ok ? (x.items === 1 ? _('1 item') : _('%d items').format(x.items || 0)) : '') ])
				]);
			})));
		if (configured.length)
			rows.push(E('p', {}, [ E('button', { 'class': 'cbi-button', 'id': 'commshub-refresh', 'click': ui.createHandlerFn(self, function() {
				return app.callRefreshInfo().then(function() {
					ui.addNotification(null, E('p', {}, [ _('Fetching now; this takes up to a minute.') ]), 'info');
					window.setTimeout(function() { refresh().catch(function() {}); }, 15000);
				});
			}) }, [ _('Fetch now') ]) ]));

		rows.push(E('h4', {}, [ _('Bulletins') ]));
		rows.push(E('p', { 'class': 'commshub-hint' }, [ _('Time, source, one fact, one action. For example: "County: water at the fairgrounds until 6 PM. Bring containers." Remove a bulletin once it is out of date.') ]));
		var list = info.bulletins || [];
		if (list.length)
			rows.push(E('table', { 'class': 'table', 'id': 'commshub-bulletins' }, list.map(function(b) {
				return E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, [ app.when(b.time) ]),
					E('td', { 'class': 'td' }, [ b.source ? E('strong', {}, [ b.source + ': ' ]) : '', b.text ]),
					E('td', { 'class': 'td' }, [ E('button', { 'class': 'cbi-button cbi-button-negative', 'data-bulletin': b.id, 'click': ui.createHandlerFn(self, function() {
						return app.callRemoveBulletin(String(b.id)).then(refresh);
					}) }, [ _('Remove') ]) ])
				]);
			})));
		var src = E('input', { 'type': 'text', 'id': 'commshub-bulletin-source', 'placeholder': _('Source (County, PUD, …)'), 'maxlength': '60', 'style': 'width:12em' });
		var text = E('input', { 'type': 'text', 'id': 'commshub-bulletin-text', 'placeholder': _('The bulletin'), 'maxlength': '300', 'style': 'width:28em;max-width:100%' });
		rows.push(E('p', {}, [ src, ' ', text, ' ', E('button', { 'class': 'cbi-button cbi-button-action', 'id': 'commshub-post', 'click': ui.createHandlerFn(self, function() {
			if (!text.value.trim()) return;
			return app.callPostBulletin(src.value.trim(), text.value.trim()).then(function(r) {
				if (!r || !r.ok) throw new Error(r && r.reason === 'clock' ? _('the router\'s clock is not set yet') : _('the router did not save it'));
				text.value = '';
				return refresh();
			}).catch(function(e) {
				ui.addNotification(null, E('p', {}, [ _('Not posted: %s').format(String(e.message || e)) ]), 'warning');
			});
		}) }, [ _('Post') ]) ]));
		return E('div', { 'class': 'cbi-section', 'id': 'commshub-info' }, rows);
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
		var self = this, box = E('div', {}, [ this.renderStatus(st || {}) ]), btnBox = E('div', {}), libBox = E('div', {}), emBox = E('div', {}), infoBox = E('div', {}), dataBox = E('div', {}), socialBox = E('div', {});
		var current = st || {};

		var draw = function(s) {
			current = s || {};
			box.replaceChildren(self.renderStatus(current));
			btnBox.replaceChildren(self.renderButton(current, flip));
			libBox.replaceChildren(self.renderLibrary(current, refresh));
			emBox.replaceChildren(self.renderEmergency(current, refresh));
			dataBox.replaceChildren(self.renderData(current, refresh));
			socialBox.replaceChildren(self.renderSocial(current, refresh));
			/* Don't redraw under the operator's typing. */
			var typing = document.activeElement && /^commshub-bulletin-/.test(document.activeElement.id || '');
			if (!typing) infoBox.replaceChildren(self.renderInfo(current, refresh));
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
		infoBox.replaceChildren(this.renderInfo(current, refresh));
		dataBox.replaceChildren(this.renderData(current, refresh));
		socialBox.replaceChildren(this.renderSocial(current, refresh));
		poll.add(function() { return refresh().catch(function() {}); }, 5);

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, [ _('Comms Hub') ]),
			E('div', { 'class': 'cbi-section' }, [ box, btnBox ]),
			emBox,
			socialBox,
			dataBox,
			infoBox,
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
