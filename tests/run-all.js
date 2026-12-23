// Lance tous les fichiers tests/test-*.js l'un après l'autre, chacun dans son propre processus,
// avec un port dédié et un dossier de données jetable (les vrais comptes ne sont jamais touchés).
const { spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const testsDir = __dirname;
const only = process.argv.slice(2);
const files = fs.readdirSync(testsDir)
  .filter(f => /^test-.*\.js$/.test(f))
  .filter(f => only.length === 0 || only.some(name => f.includes(name)))
  .sort();

// Port libre choisi par le système : un numéro fixe peut déjà être pris par une connexion
// sortante d'un autre programme (sous Windows, elles peuvent utiliser n'importe quel port).
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '0.0.0.0', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function runAll() {
  const results = [];

  for (const file of files) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'melovix-test-'));
    const started = Date.now();
    console.log(`\n▶ ${file}`);

    const run = spawnSync(process.execPath, [path.join(testsDir, file)], {
      cwd: path.join(testsDir, '..'),
      env: { ...process.env, PORT: String(await freePort()), MELOVIX_DATA_DIR: dataDir },
      stdio: 'inherit',
      timeout: 180000
    });

    fs.rmSync(dataDir, { recursive: true, force: true });
    const ok = run.status === 0;
    // Code de sortie affiché en cas d'échec : il distingue un test raté d'un arrêt brutal.
    if (!ok) console.log(`   (arrêt : code ${run.status}, signal ${run.signal || 'aucun'})`);
    results.push({ file, ok, seconds: ((Date.now() - started) / 1000).toFixed(1) });
  }

  console.log('\n================ RÉSUMÉ ================');
  for (const r of results) {
    console.log(`${r.ok ? '✅' : '❌'} ${r.file} (${r.seconds}s)`);
  }
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} fichiers de test réussis`);
  process.exit(failed === 0 ? 0 : 1);
}

runAll();
