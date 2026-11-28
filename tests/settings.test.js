/*
 * The settings are described once, in schema() in common.js; this holds
 * everything else to it:
 *   - LuCI's settings.js offers exactly the schema's settings (run here
 *     against a stand-in for LuCI's form)
 *   - the GL panel's form is drawn from the schema
 *   - the panel module's FIELDS accept exactly those settings
 *   - /etc/config/commshub holds the schema's defaults, and the backend
 *     reads every setting
 *   - the page's checks accept and refuse the values the backend does
 *   - every .format() string writes a literal percent as %%
 *   - the program reports the package version
 * Run: node tests/settings.test.js
 */
var fs = require('fs'), path = require('path');
var PKG = path.join(__dirname, '..', 'luci-app-commshub');
var read = function(p) { return fs.readFileSync(path.join(PKG, p), 'utf8'); };
var fail = 0;
function eq(got, want, name) {
	var g = JSON.stringify(got), w = JSON.stringify(want), good = g === w;
	if (!good) fail++;
	console.log((good ? 'ok   ' : 'FAIL ') + name + (good ? '' : ' (got ' + g + ', expected ' + w + ')'));
}
function sorted(a) { return a.slice().sort(); }

/* ------------------------------------------------------------- schema */
global._ = function(s) { return s; };
String.prototype.format = function() { var a = arguments, i = 0; return this.replace(/%(\.\d+)?[sdf%]/g, function(m) { return m === '%%' ? '%' : String(a[i++]); }); };
var app = new Function('baseclass', 'rpc', read('htdocs/luci-static/resources/commshub/common.js'))(
	{ extend: function(o) { return o; } },
	{ declare: function() { return function() { return Promise.resolve({}); }; } });
var schema = app.schema();
var keys = schema.map(function(f) { return f.key; });

/* -------------------------------------------------------------- LuCI */
var luci = [];
var form = {
	Map: function() {
		this.section = function() {
			return { option: function(cls, name) { if (!cls) throw new Error('no form class for ' + name); luci.push(name); return {}; } };
		};
		this.render = function() { return Promise.resolve(); };
	},
	Flag: 'Flag', Value: 'Value', NamedSection: 'NamedSection'
};
var settings = new Function('view', 'form', 'app', read('htdocs/luci-static/resources/view/commshub/settings.js'))(
	{ extend: function(o) { return o; } }, form, app);
settings.render();
eq(sorted(luci), sorted(keys), 'LuCI Settings offers exactly the schema\'s settings');

/* ------------------------------------------------------------ GL form */
var gl = read('htdocs/luci-static/resources/commshub/gl.js');
eq(/app\.schema\(\)/.test(gl), true, 'the GL panel form is drawn from the schema');
eq(sorted(Array.from(new Set(schema.map(function(f) { return f.type; })))).filter(function(t) { return gl.indexOf("'" + t + "'") < 0 && t !== 'text'; }), [],
	'the GL panel form handles every field type in the schema');

/* ------------------------------------------------- the panel module */
var lua = read('root/usr/lib/oui-httpd/rpc/commshub');
var fields = (/local FIELDS = \{\n([\s\S]*?)\n\}/.exec(lua)[1].match(/^    (\w+) = \{/gm) || []).map(function(l) { return l.trim().split(' ')[0]; });
eq(sorted(fields), sorted(keys), 'the GL panel module accepts exactly the schema\'s settings');

/* ------------------------------------------- defaults and the backend */
var conf = {}, cm, re = /option (\w+) '([^']*)'/g, cfg = read('root/etc/config/commshub');
while ((cm = re.exec(cfg))) conf[cm[1]] = cm[2];
schema.forEach(function(f) { eq(conf[f.key], f.def, '/etc/config/commshub has the schema\'s default for ' + f.key); });
var backend = read('root/usr/bin/commshub');
eq(keys.filter(function(k) { return backend.indexOf('$CONFIG.main.' + k + '"') < 0; }), [], 'the backend reads every setting');
eq(keys.map(function(k) { return (new RegExp(k.toUpperCase() + '=\\$\\{' + k.toUpperCase() + ':-([^}]*)\\}').exec(backend) || [])[1]; })
	.map(function(v, i) { return v == null ? schema[i].def : v; }), schema.map(function(f) { return f.def; }), 'the backend falls back to the schema\'s defaults');

/* -------------------------------------------- the checks agree */
var byKey = {}; schema.forEach(function(f) { byKey[f.key] = f; });
/* The same cases the backend test and the panel module's checks are
 * written to: ip_prefix in the backend, ipaddr() in the module. */
var ipCases = [ [ '192.168.20.1', true ], [ '10.44.0.1', true ], [ '172.16.5.1', true ], [ '172.32.0.1', false ], [ '8.8.8.1', false ],
	[ '192.168.20.2', false ], [ '192.168.256.1', false ], [ '192.168.20.1;reboot', false ], [ '', false ] ];
eq(ipCases.map(function(c) { return app.checkValue(byKey.ipaddr, c[0]) === true; }), ipCases.map(function(c) { return c[1]; }),
	'the page accepts exactly the private .1 addresses');
var ssidCases = [ [ 'Hey Neighbor', true ], [ 'Joe\'s "Wi-Fi"', true ], [ 'x'.repeat(32), true ], [ 'x'.repeat(33), false ],
	[ 'é'.repeat(16), true ], [ 'é'.repeat(17), false ], [ 'a\nb', false ], [ '', false ] ];
eq(ssidCases.map(function(c) { return app.checkValue(byKey.ssid, c[0]) === true; }), ssidCases.map(function(c) { return c[1]; }),
	'the page accepts network names of up to 32 bytes without control characters');

var lineCases = [ [ '', true ], [ 'the Garcias at 14 Maple', true ], [ 'x'.repeat(300), true ], [ 'x'.repeat(301), false ],
	[ 'é'.repeat(150), true ], [ 'é'.repeat(151), false ], [ 'a\tb', false ], [ '<b>bold</b> & "quotes"', true ] ];
eq(lineCases.map(function(c) { return app.checkValue(byKey.welcome_note, c[0]) === true; }), lineCases.map(function(c) { return c[1]; }),
	'the page accepts welcome lines of up to 300 bytes without control characters (empty is fine)');

var domainCases = [ [ '', true ], [ 'county.example.gov', true ], [ 'a.example.org b.example.com', true ], [ 'County.Example.GOV', true ],
	[ 'localhost', false ], [ 'x;reboot.com', false ], [ '-bad.example', false ], [ 'a..b', false ], [ '$(id).example', false ] ];
eq(domainCases.map(function(c) { return app.checkValue(byKey.allow_extra, c[0]) === true; }), domainCases.map(function(c) { return c[1]; }),
	'the page accepts only DNS names (with a dot) in the extra allowed names');

var numCases = {
	cap_down_kbps: [ [ '256', true ], [ '16', true ], [ '15', false ], [ '100001', false ], [ '0256', false ], [ '1;reboot', false ], [ '', false ] ],
	social_minutes: [ [ '30', true ], [ '5', true ], [ '180', true ], [ '4', false ], [ '181', false ], [ '030', false ], [ '', false ] ],
	budget_mb: [ [ '3000', true ], [ '0', true ], [ '1000000', true ], [ '1000001', false ], [ '-5', false ], [ '00', false ], [ '', false ] ]
};
Object.keys(numCases).forEach(function(k) {
	eq(numCases[k].map(function(c) { return app.checkValue(byKey[k], c[0]) === true; }), numCases[k].map(function(c) { return c[1]; }),
		'the page checks ' + k + ' as the module and backend do');
});

var infoCases = {
	nws_zone: [ [ '', true ], [ 'ORC039', true ], [ 'ORZ118', true ], [ 'orc039', false ], [ 'ORC039;reboot', false ], [ 'ORX039', false ] ],
	nws_grid: [ [ '', true ], [ 'PQR/85,39', true ], [ 'PQR/85,39;id', false ], [ 'PQ/85,39', false ], [ 'PQR/85', false ] ],
	info_contact: [ [ '', true ], [ 'hub@example.org', true ], [ 'a.b+c@mail.example.co', true ], [ 'x@y.org) $(id', false ], [ 'no-at.example.org', false ] ],
	incidents_box: [ [ '', true ], [ '-124.25,43.40,-121.75,44.30', true ], [ '-124.25, 43.40, -121.75, 44.30', true ], [ '-121,43,-124,44', false ],
		[ '-124,43,-121', false ], [ '-124,43,-121,44;id', false ], [ '-190,43,-121,44', false ] ]
};
Object.keys(infoCases).forEach(function(k) {
	eq(infoCases[k].map(function(c) { return app.checkValue(byKey[k], c[0]) === true; }), infoCases[k].map(function(c) { return c[1]; }),
		'the page checks ' + k + ' as the module and backend do');
});

/* ------------------------------------------------------------ format */
var bare = [];
[ 'htdocs/luci-static/resources/commshub/common.js', 'htdocs/luci-static/resources/commshub/gl.js',
  'htdocs/luci-static/resources/view/commshub/overview.js', 'htdocs/luci-static/resources/view/commshub/settings.js' ].forEach(function(p) {
	var src = read(p), m, fre = /'((?:[^'\\]|\\.)*)'\)?\s*\.format\(/g;
	/* "%%" is a literal percent: take the pairs out, then look for a bare one. */
	while ((m = fre.exec(src))) if (/%(?![sdfhu]|\.\d)/.test(m[1].replace(/%%/g, ''))) bare.push(p + ': ' + m[1]);
});
eq(bare, [], 'every .format() string writes a literal percent as %%');

var version = /^PKG_VERSION:=(.*)$/m.exec(read('Makefile'))[1];
eq(/^VERSION=(\S+)/m.exec(backend)[1], version, 'the program reports the package version');
console.log(fail ? '\n' + fail + ' check(s) failed' : '\nall checks passed');
process.exit(fail ? 1 : 0);
