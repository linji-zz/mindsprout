import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.join(root, '.deploy', 'tunnel');
const binary = path.join(directory, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
const configFile = path.join(directory, 'config.yml');
const credentialsFile = path.join(directory, 'credentials.json');
const stateFile = path.join(directory, 'state.json');
const envFile = path.join(root, '.env');
const hostname = 'test.mindsprout.cyou';
const origin = 'http://127.0.0.1:3000';
const tunnelName = 'mindsprout-local-test';

function environment() {
  return { ...(existsSync(envFile) ? dotenv.parse(readFileSync(envFile)) : {}), ...process.env };
}

function prepareEnvironment() {
  const source = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  const existing = dotenv.parse(source);
  const allowed = new Set((existing.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean));
  allowed.add(`https://${hostname}`);
  const updates = {
    HOST: '127.0.0.1', PORT: '3000',
    ALLOWED_ORIGINS: [...allowed].join(','),
  };
  // Preserve unrelated settings and comments; never print model keys or passwords.
  let text = source;
  for (const [key, value] of Object.entries(updates)) {
    const pattern = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=.*$`, 'gm');
    const line = `${key}=${JSON.stringify(value)}`;
    text = pattern.test(text) ? text.replace(pattern, () => line) : `${text.trimEnd()}\n${line}\n`;
  }
  writeFileSync(envFile, text, { mode: 0o600 });
  console.log('Local binding and the HTTPS origin are configured. Initialize your admin at http://127.0.0.1:3000 before sharing.');
}

function command(args, capture = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { cwd: root, windowsHide: true, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
    let output = '';
    if (capture) child.stdout.on('data', data => { output += data; });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve(output) : reject(new Error(`cloudflared ${args[0]} failed (exit ${code}).`)));
  });
}

async function request(url, options = {}) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(5000) });
}

async function verifyProtection() {
  const env = environment();
  if (env.HOST !== '127.0.0.1' || env.PORT !== '3000') {
    throw new Error('Run npm run share:setup first. Sharing requires HOST=127.0.0.1 and PORT=3000.');
  }
  const anonymous = await request(`${origin}/api/health`);
  if (anonymous.status !== 401) throw new Error('The application API on port 3000 is not protected. Restart it before sharing.');
  const response = await request(`${origin}/api/auth/session`, { headers: { Origin: `https://${hostname}` } });
  if (!response.ok) throw new Error('The HTTPS origin is not allowed. Restart the app with the current .env settings.');
  const state = await response.json();
  if (!state.required || state.needsSetup !== false) throw new Error('Create your admin at http://127.0.0.1:3000 before sharing.');
  const rejected = await request(`${origin}/api/health`, { headers: { Origin: 'https://invalid.example' } });
  if (rejected.status !== 403) throw new Error('The application did not reject an unexpected origin.');
  console.log('Verified: anonymous access blocked, accounts initialized, HTTPS origin allowed, unexpected origin blocked.');
}

async function setup() {
  prepareEnvironment();
  if (!existsSync(binary)) throw new Error('Install cloudflared in .deploy/tunnel first; see docs/local-domain-access.md.');
  if (!existsSync(path.join(os.homedir(), '.cloudflared', 'cert.pem'))) {
    console.log('Complete the official Cloudflare browser login and authorize mindsprout.cyou.');
    await command(['tunnel', 'login']);
  }
  let tunnelId;
  if (existsSync(stateFile)) {
    tunnelId = JSON.parse(readFileSync(stateFile, 'utf8')).tunnelId;
  } else if (existsSync(credentialsFile)) {
    tunnelId = JSON.parse(readFileSync(credentialsFile, 'utf8')).TunnelID;
  } else {
    const tunnels = JSON.parse(await command(['tunnel', 'list', '--output', 'json'], true)) ?? [];
    if (!Array.isArray(tunnels)) throw new Error('Unexpected tunnel list response from cloudflared.');
    if (tunnels.some(tunnel => tunnel.name === tunnelName && !tunnel.deleted_at)) {
      throw new Error(`Tunnel ${tunnelName} already exists, but its credentials are missing locally. Restore its credentials before proceeding.`);
    }
    await command(['tunnel', 'create', '--credentials-file', credentialsFile, tunnelName]);
    tunnelId = JSON.parse(readFileSync(credentialsFile, 'utf8')).TunnelID;
  }
  if (!/^[0-9a-f-]{36}$/i.test(tunnelId || '') || !existsSync(credentialsFile)) throw new Error('The local tunnel credentials are incomplete.');
  const config = [
    `tunnel: ${tunnelId}`, `credentials-file: ${JSON.stringify(credentialsFile)}`,
    'protocol: http2',
    'ingress:', `  - hostname: ${hostname}`, `    service: ${origin}`, '  - service: http_status:404', '',
  ].join('\n');
  writeFileSync(configFile, config, { mode: 0o600 });
  writeFileSync(stateFile, JSON.stringify({ tunnelId, hostname, origin }, null, 2), { mode: 0o600 });
  await command(['tunnel', '--config', configFile, 'ingress', 'validate']);
  // Do not overwrite existing DNS records. cloudflared refuses conflicts by default.
  await command(['tunnel', 'route', 'dns', tunnelId, hostname]);
  console.log(`Ready: https://${hostname}. Run npm run share:start to connect.`);
}

async function start() {
  if (!existsSync(binary) || !existsSync(configFile) || !existsSync(stateFile)) throw new Error('Run npm run share:setup first.');
  const env = environment();
  const { tunnelId } = JSON.parse(readFileSync(stateFile, 'utf8'));
  let app;
  let tunnel;
  let stopping = false;
  function stop(code = 0) {
    if (stopping) return;
    stopping = true;
    tunnel?.kill('SIGTERM');
    app?.kill('SIGTERM');
    process.exitCode = code;
  }
  process.on('SIGINT', () => stop());
  process.on('SIGTERM', () => stop());
  try {
    let reachable = false;
    try { reachable = (await request(`${origin}/healthz`)).ok; } catch { /* Start the local app below. */ }
    if (!reachable) {
      if (!existsSync(path.join(root, 'dist', 'index.html'))) throw new Error('Build the frontend first: npm run build');
      app = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: root, env, windowsHide: true, stdio: 'inherit' });
      let appError;
      app.on('error', error => { appError = error; });
      app.on('exit', code => { if (!stopping) { console.error(`Local app stopped (exit ${code}).`); stop(1); } });
      for (let attempt = 0; attempt < 40 && !stopping; attempt++) {
        if (appError) throw appError;
        try { if ((await request(`${origin}/healthz`)).ok) break; } catch { /* Wait for startup. */ }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }
    if (stopping) return;
    await verifyProtection();
    console.log(`Sharing https://${hostname}. Press Ctrl+C to stop the tunnel${app ? ' and app' : ' (the existing local app keeps running)'}.`);
    tunnel = spawn(binary, ['tunnel', '--config', configFile, 'run', tunnelId], { cwd: root, windowsHide: true, stdio: 'inherit' });
    tunnel.on('error', error => { console.error(error.message); stop(1); });
    tunnel.on('exit', code => { if (!stopping) stop(code || 1); });
  } catch (error) { stop(1); throw error; }
}

async function stopSharing() {
  if (process.platform !== 'win32') throw new Error('On this platform, stop sharing with Ctrl+C in the startup terminal.');
  if (!existsSync(stateFile)) throw new Error('No local tunnel has been configured.');
  const { tunnelId } = JSON.parse(readFileSync(stateFile, 'utf8'));
  if (!/^[0-9a-f-]{36}$/i.test(tunnelId || '')) throw new Error('Invalid local tunnel ID.');
  // Match both the executable path and tunnel ID before stopping any process.
  const script = `
    $ErrorActionPreference = 'Stop'
    $matches = @(Get-CimInstance Win32_Process -Filter "Name = 'cloudflared.exe'" | Where-Object {
      $_.ExecutablePath -eq $env:MINDSPROUT_SHARE_BINARY -and
      $_.CommandLine -match ('\\b' + [regex]::Escape($env:MINDSPROUT_SHARE_TUNNEL_ID) + '\\b')
    })
    foreach ($connector in $matches) { Stop-Process -Id $connector.ProcessId -ErrorAction Stop }
    Write-Output ("Stopped " + $matches.Count + " local sharing connector(s).")
  `;
  await new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      cwd: root, windowsHide: true, stdio: 'inherit',
      env: { ...process.env, MINDSPROUT_SHARE_BINARY: binary, MINDSPROUT_SHARE_TUNNEL_ID: tunnelId },
    });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Stopping the tunnel failed (exit ${code}).`)));
  });
}

try {
  mkdirSync(directory, { recursive: true });
  const action = process.argv[2];
  if (action === 'setup') await setup();
  else if (action === 'start') await start();
  else if (action === 'stop') await stopSharing();
  else if (action === 'verify') await verifyProtection();
  else if (action === 'prepare') prepareEnvironment();
  else if (action === 'credentials') {
    console.log(`Website: https://${hostname}\nUsers register their own accounts. Passwords cannot be displayed. Admin recovery: npm run account:recover -- <username>`);
  } else throw new Error('Usage: node scripts/share-local.mjs setup|start|stop|credentials|verify|prepare');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
