'use strict';
'require view';
'require form';
'require commshub.common as app';

/*
 * Comms Hub - Settings (UCI config /etc/config/commshub), drawn from the
 * schema in common.js, which the GL panel's form (gl.js) is drawn from too.
 * The hub's on/off switch is on the Overview, not here.
 * SPDX-License-Identifier: MIT
 */

var CLASSES = { flag: 'Flag', text: 'Value' };

return view.extend({
	render: function() {
		var m, s, o;

		m = new form.Map('commshub', _('Comms Hub – Settings'),
			_('The open network neighbors join while the hub is on.'));

		s = m.section(form.NamedSection, 'main', 'commshub');
		s.anonymous = true;
		s.addremove = false;

		app.schema().forEach(function(f) {
			o = s.option(form[CLASSES[f.type]], f.key, f.label, f.desc || null);
			o.default = f.def;
			o.rmempty = !!f.optional;
			if (f.type === 'text') {
				o.placeholder = f.placeholder || f.def;
				o.validate = function(section_id, value) { return app.checkValue(f, value); };
			}
		});

		return m.render();
	}
});
