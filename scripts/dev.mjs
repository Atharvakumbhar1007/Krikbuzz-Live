import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tsxCli = path.join(rootDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const viteCli = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');

if (!existsSync(tsxCli) || !existsSync(viteCli)) {
  process.stderr.write('Missing local dev dependencies. Run npm ci first.\n');
  process.exit(1);
}

const isWindows = process.platform === 'win32';
const children = [];
let shuttingDown = false;

function killChildTree(child) {
  if (!child || child.exitCode !== null || !child.pid) {
    return;
  }
  if (isWindows) {
    const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
      stdio: 'ignore',
      windowsHide: true,
    });
    killer.unref();
  } else {
    try {
      child.kill('SIGTERM');
    } catch {
      // Child already exited.
    }
  }
}

function stopAll(exitCode) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  for (const child of children) {
    killChildTree(child);
  }
  setTimeout(() => {
    process.exit(exitCode);
  }, 400).unref();
}

function startProcess(name, args) {
  const child = spawn(process.execPath, args, {
    cwd: rootDir,
    stdio: 'inherit',
    env: process.env,
    windowsHide: false,
  });

  children.push(child);

  child.on('exit', (code, signal) => {
    if (!shuttingDown) {
      const reason = signal ? `signal ${signal}` : `code ${code ?? 0}`;
      process.stderr.write(`[dev] ${name} exited (${reason}); stopping remaining processes.\n`);
      stopAll(typeof code === 'number' ? code : 1);
    }
  });

  child.on('error', (error) => {
    process.stderr.write(`[dev] Failed to start ${name}: ${error.message}\n`);
    stopAll(1);
  });
}

process.once('SIGINT', () => stopAll(0));
process.once('SIGTERM', () => stopAll(0));

startProcess('api', [tsxCli, 'watch', 'server/main.ts']);
startProcess('web', [viteCli]);
