// floor guard: keep this file parseable by old node
var v = process.versions.node;
if (Number(v.split('.')[0]) < 22) {
  process.stderr.write('migrate: node ' + v + ' too old (need 22); see the Requirements section of the groundwork README\n');
  process.exitCode = 3;
} else {
  import('./lib/migrate-run.mjs').then(function (m) { return m.main(process.argv.slice(2)); }).then(
    function (code) { process.exitCode = code; },
    function (e) { process.stderr.write((e && e.name === 'SetupError' ? 'migrate: ' + e.message : (e && e.stack) || String(e)) + '\n'); process.exitCode = 2; });
}
