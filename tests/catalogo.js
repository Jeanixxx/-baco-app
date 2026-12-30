/* Escribe aurora-tools.json: el catálogo que Android entrega a Aurora sin abrir la app (AuroraProvider.kt).
 * Correr después de cambiar una herramienta en js/abaco-aurora-tools.js: node tests/catalogo.js
 */
const fs = require('node:fs');
const path = require('node:path');
const T = require('../js/abaco-aurora-tools.js');

const FILE = path.resolve(__dirname, '..', 'aurora-tools.json');
const text = () => '{"ok": true, "tools": [\n' + T.catalog().map((t) => JSON.stringify(t)).join(',\n') + '\n]}\n';

if (require.main === module) fs.writeFileSync(FILE, text());
module.exports = { FILE, text };
