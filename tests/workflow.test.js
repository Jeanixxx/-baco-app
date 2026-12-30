/* Las ramas de prueba (actualizacion-*) compilan, pero nunca tocan el APK que se instala desde el enlace fijo.
 * Ejecutar: node --test tests/workflow.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const yml = fs.readFileSync(path.resolve(__dirname, '..', '.github', 'workflows', 'android-apk.yml'), 'utf8');
const steps = yml.split(/\n {6}- /).slice(1);

test('todo paso que toca el release exige que no sea una rama actualizacion-*', () => {
  assert.match(yml, /- 'actualizacion-\*\*'/);
  const release = steps.filter((s) => /gh release|softprops|abaco\.apk --clobber/.test(s));
  assert.equal(release.length, 1);
  assert.match(release[0], /\n\s+if: \$\{\{ \(.*\) && !startsWith\(github\.ref_name, 'actualizacion-'\) \}\}/);
});
