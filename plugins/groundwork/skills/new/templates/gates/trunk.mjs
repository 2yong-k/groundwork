// floor guard: keep this file parseable by old node
var v = process.versions.node;
if (Number(v.split('.')[0]) < 22) {
  process.stderr.write('trunk: node ' + v + ' too old (need 22); see the Requirements section of the groundwork README\n');
  process.exitCode = 2;
} else {
  Promise.all([import('node:fs'), import('node:url')]).then(function (mods) {
    var missing = missingFile(mods[0], mods[1]);
    if (missing !== '') {
      process.stderr.write(missing + '\n');
      return 2;
    }
    return import('./lib/trunk/merge.mjs').then(function (m) { return m.main(process.argv.slice(2)); });
  }).then(
    function (code) { process.exitCode = code; },
    function (e) { process.stderr.write((e && e.name === 'SetupError' ? 'trunk: ' + e.message : (e && e.stack) || String(e)) + '\n'); process.exitCode = 2; });
}

// The first file trunk needs that is not next to this one, as the line that names it; '' when all are there.
function missingFile(fs, url) {
  var parts = ['paths', 'io', 'git', 'spawn', 'lock', 'core', 'scan', 'tidy', 'map', 'open', 'integrate', 'merge'];
  var dir = url.fileURLToPath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');
  var shown = process.platform === 'win32' ? dir.replace(/\\/g, '/') : dir;
  var isFile = function (rel) {
    try {
      return fs.statSync(dir + '/' + rel).isFile();
    } catch (e) {
      return false;
    }
  };
  for (var i = 0; i < parts.length; i += 1) {
    if (!isFile('lib/trunk/' + parts[i] + '.mjs')) {
      return 'trunk.mjs: no ' + shown + '/lib/trunk/' + parts[i] + '.mjs — copy lib/trunk/ along with trunk.mjs, next to it';
    }
  }
  if (!isFile('check-docs.mjs')) return 'trunk.mjs: no ' + shown + '/check-docs.mjs — copy it along with trunk.mjs, next to it';
  var libs = ['proc', 'text'];
  for (var j = 0; j < libs.length; j += 1) {
    if (!isFile('lib/' + libs[j] + '.mjs')) return 'trunk.mjs: no ' + shown + '/lib/' + libs[j] + '.mjs — copy lib/ along with trunk.mjs, next to it';
  }
  return '';
}
