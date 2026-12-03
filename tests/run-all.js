// Lance tous les fichiers tests/test-*.js l'un après l'autre, chacun dans son propre processus,
// avec un port dédié et un dossier de données jetable (les vrais comptes ne sont jamais touchés).
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const testsDir = __dirname;
const only = process.argv.slice(2);
const files = fs.readdirSync(testsDir)
  .filter(f => /^test-.*\.js$/.test(f))
  .filter(f => only.length === 0 || only.some(name => f.includes(name)))
  .sort();

const results = [];
let port = 3990;

for (const file of files) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'melovix-test-'));
  const started = Date.now();
  console.log(`\n▶ ${file}`);

  const run = spawnSync(process.execPath, [path.join(testsDir, file)], {
    cwd: path.join(testsDir, '..'),
    env: { ...process.env, PORT: String(port++), MELOVIX_DATA_DIR: dataDir },
    stdio: 'inherit',
    timeout: 180000
  });

  fs.rmSync(dataDir, { recursive: true, force: true });
  const ok = run.status === 0;
  results.push({ file, ok, seconds: ((Date.now() - started) / 1000).toFixed(1) });
}

console.log('\n================ RÉSUMÉ ================');
for (const r of results) {
  console.log(`${r.ok ? '✅' : '❌'} ${r.file} (${r.seconds}s)`);
}
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} fichiers de test réussis`);
process.exit(failed === 0 ? 0 : 1);
