// Optional executables are detected locally; no commands or network requests run.
import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const TOOL_NAMES = ['yt-dlp', 'ffmpeg', 'whisper-ctranslate2', 'whisper', 'tesseract'];

function checkExecutable(candidate, mode) {
  accessSync(candidate, mode);
  if (!statSync(candidate).isFile()) throw new Error('Not an executable file.');
}

export function findExecutable(name, { env = process.env, platform = process.platform, accessible = checkExecutable } = {}) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const searchPath = env.PATH ?? env.Path ?? '';
  const extensions = platform === 'win32' ? (env.PATHEXT ?? '.EXE').split(';') : [''];
  // Only absolute entries: a relative one ('.', 'bin') would resolve against the working directory, which
  // is usually this repository, so a planted file there could run in place of a real tool.
  for (const dir of searchPath.split(paths.delimiter).filter((d) => d && paths.isAbsolute(d))) {
    for (const ext of extensions) {
      // spawn without a shell: Windows batch wrappers are not executable here.
      if (platform === 'win32' && ext.toLowerCase() !== '.exe') continue;
      const candidate = paths.resolve(dir, name + ext);
      try {
        accessible(candidate, platform === 'win32' ? constants.F_OK : constants.X_OK);
        return candidate;
      } catch { /* try the next PATH entry */ }
    }
  }
  return null;
}

export function detectTools(lookup = findExecutable) {
  return Object.fromEntries(TOOL_NAMES.map((name) => [name, lookup(name) || null]));
}

// A tool can start helpers of its own (yt-dlp runs ffmpeg). On POSIX each tool gets its own process group,
// so a stop reaches the whole tree; on Windows taskkill /T does the same.
const running = new Set();

function killTree(child, signal = 'SIGKILL') {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill(signal));
    } catch { child.kill(signal); }
    return;
  }
  try { process.kill(-child.pid, signal); } catch { child.kill(signal); }
}

// A tool in its own process group no longer gets the terminal's Ctrl-C, so pass a stop on to every running tool.
function stopAll(signal) {
  for (const child of running) killTree(child);
  forget();
  process.kill(process.pid, signal);
}
const onSigint = () => stopAll('SIGINT');
const onSigterm = () => stopAll('SIGTERM');
const onSighup = () => stopAll('SIGHUP'); // the terminal window was closed
const onExit = () => { for (const child of running) killTree(child); };
function remember(child) {
  if (!running.size && process.platform !== 'win32') {
    process.once('SIGINT', onSigint);
    process.once('SIGTERM', onSigterm);
    process.once('SIGHUP', onSighup);
    process.once('exit', onExit);
  }
  running.add(child);
}
function forget(child) {
  if (child) running.delete(child);
  else running.clear();
  if (!running.size) {
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
    process.off('SIGHUP', onSighup);
    process.off('exit', onExit);
  }
}

// Await each foreground command; never invoke a shell or silently ignore errors.
// `timeout` (ms, 0 = none) kills a stalled tool and everything it started and reports it as an error, so a hung
// download cannot hang the capture (and the agent waiting for it).
export function runCommand(command, args, { cwd, maxBuffer = 16 * 1024 * 1024, timeout = 0 } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' }); }
    catch (error) { resolve({ status: null, error, stdout: '', stderr: '' }); return; }
    if (child.pid !== undefined) remember(child);
    let stdout = '';
    let stderr = '';
    let error;
    let bytes = 0;
    let stopped = false;
    let exited = false;
    let exitStatus = null;
    // Only the first stop counts: a timeout that fires after the output limit stopped the tool (before it exited)
    // keeps the first error and does not kill the tree again.
    const stop = (reason) => {
      if (stopped) return;
      error = reason;
      stopped = true;
      if (timer) clearTimeout(timer);
      killTree(child);
      // The tool may have exited already while a helper outside its group keeps a pipe open: settle now.
      if (exited) release(exitStatus);
    };
    const timer = timeout > 0 ? setTimeout(() => {
      stop(new Error(`Timed out after ${timeout / 1000} s; the tool was stopped.`));
    }, timeout) : null;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    const collect = (target) => (chunk) => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > maxBuffer) {
        stop(new Error('Tool output exceeded the capture log limit.'));
        return;
      }
      if (target === 'stdout') stdout += chunk;
      else stderr += chunk;
    };
    child.stdout.on('data', collect('stdout'));
    child.stderr.on('data', collect('stderr'));
    let settled = false;
    const settle = (status) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      forget(child);
      resolve({ status, stdout, stderr, error });
    };
    child.on('error', (err) => {
      error ??= err;
      // A tool that never started may not emit 'close'; settle now (a later 'close' changes nothing).
      if (child.pid === undefined) settle(null);
    });
    // A stopped tool's output pipes can stay open in a helper that escaped the kill; do not wait for them.
    const release = (status) => {
      child.stdout.destroy();
      child.stderr.destroy();
      settle(status);
    };
    child.on('exit', (status) => {
      exited = true;
      exitStatus = status;
      if (stopped) release(status);
    });
    child.on('close', (status) => settle(status));
  });
}
