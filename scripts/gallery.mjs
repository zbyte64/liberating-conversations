#!/usr/bin/env node
/**
 * Start the web dev server and print the design review gallery URL. Reuses `dev:web` (Vite on
 * port 5173); the gallery routes are dev-only and answer 404 in production builds.
 */
import { spawn } from 'node:child_process';

const url = 'http://localhost:5173/gallery';
console.log(`Design review gallery: ${url}`);

const child = spawn('pnpm', ['run', 'dev:web'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
