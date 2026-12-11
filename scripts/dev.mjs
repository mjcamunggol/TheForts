import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeModules = path.join(root, 'node_modules');

const children = [
  spawn(process.execPath, [path.join(nodeModules, 'vite', 'bin', 'vite.js')], {
    cwd: root,
    stdio: 'inherit',
  }),
  spawn(
    process.execPath,
    [
      path.join(nodeModules, 'wrangler', 'bin', 'wrangler.js'),
      'pages',
      'dev',
      'public',
      '--port',
      '8788',
      '--binding',
      'AI=disabled',
      '--binding',
      'ENVIRONMENT=local',
      '--binding',
      'PUBLIC_SITE_URL=http://localhost:5173',
    ],
    { cwd: root, stdio: 'inherit' }
  ),
];

let stopping = false;

function stopChildren(signal = 'SIGTERM') {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) child.kill(signal);
  }
}

for (const child of children) {
  child.on('error', (error) => {
    console.error('Failed to start development server:', error.message);
    process.exitCode = 1;
    stopChildren();
  });
  child.on('exit', (code) => {
    if (!stopping) {
      process.exitCode = code ?? 1;
      stopChildren();
    }
  });
}

process.on('SIGINT', () => stopChildren('SIGINT'));
process.on('SIGTERM', () => stopChildren('SIGTERM'));
