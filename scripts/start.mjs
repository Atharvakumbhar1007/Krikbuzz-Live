import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverEntry = path.join(rootDir, 'dist-server', 'server', 'main.js');
const clientIndex = path.join(rootDir, 'dist', 'client', 'index.html');

if (!existsSync(serverEntry)) {
  process.stderr.write(
    'Compiled server not found at dist-server/server/main.js. Run npm run build first.\n',
  );
  process.exit(1);
}

if (!existsSync(clientIndex)) {
  process.stderr.write(
    'Built client not found at dist/client/index.html. Run npm run build first.\n',
  );
  process.exit(1);
}

// Always force production mode so static SPA serving and 0.0.0.0 default host apply on Windows and Linux.
process.env.NODE_ENV = 'production';

await import('../dist-server/server/main.js');
