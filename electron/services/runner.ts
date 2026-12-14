import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { CommandResult } from '../types';

export interface RunCommandOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  onOutput?: (chunk: string) => void;
  timeoutMs?: number;
}

export interface DvcExecutable {
  exe: string;
  baseArgs: string[];
  display: string;
}

let cachedDvcExec: DvcExecutable | null = null;
let cachedGitExec: string | null = null;

export function runCommand(
  exe: string,
  args: string[],
  options: RunCommandOptions = {}
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      cwd: options.cwd,
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
        LC_ALL: 'C.UTF-8',
        GIT_TERMINAL_PROMPT: '0',
        ...options.env,
      },
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const stdoutDecoder = new StringDecoder('utf-8');
    const stderrDecoder = new StringDecoder('utf-8');
    let timer: NodeJS.Timeout | undefined;

    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        child.kill();
        reject(new Error(`Command timed out after ${options.timeoutMs}ms: ${exe} ${args.join(' ')}`));
      }, options.timeoutMs);
    }

    child.stdout?.on('data', (buf: Buffer) => {
      stdoutChunks.push(buf);
      if (options.onOutput) {
        const text = stdoutDecoder.write(buf);
        if (text) options.onOutput(text);
      }
    });

    child.stderr?.on('data', (buf: Buffer) => {
      stderrChunks.push(buf);
      if (options.onOutput) {
        const text = stderrDecoder.write(buf);
        if (text) options.onOutput(text);
      }
    });

    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (options.onOutput) {
        const tailOut = stdoutDecoder.end();
        if (tailOut) options.onOutput(tailOut);
        const tailErr = stderrDecoder.end();
        if (tailErr) options.onOutput(tailErr);
      }
      resolve({
        code: code ?? -1,
        stdout: Buffer.concat(stdoutChunks).toString('utf-8'),
        stderr: Buffer.concat(stderrChunks).toString('utf-8'),
      });
    });
  });
}

export function clearDvcCache(): void {
  cachedDvcExec = null;
}

export async function resolveGitCommand(): Promise<string> {
  if (cachedGitExec) {
    return cachedGitExec;
  }

  try {
    const whichCmd = process.platform === 'win32' ? 'where' : 'which';
    const res = await runCommand(whichCmd, ['git'], { timeoutMs: 4000 });
    if (res.code === 0) {
      const firstLine = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (firstLine && fs.existsSync(firstLine)) {
        cachedGitExec = firstLine;
        return cachedGitExec;
      }
    }
  } catch {
    // ignore
  }

  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files\\Git\\cmd\\git.exe',
      'C:\\Program Files (x86)\\Git\\cmd\\git.exe',
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'cmd', 'git.exe') : '',
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'UGit', 'resources', 'app', 'git', 'cmd', 'git.exe') : '',
      'C:\\Program Files\\UGit\\resources\\app\\git\\cmd\\git.exe',
      process.env.USERPROFILE ? path.join(process.env.USERPROFILE, 'scoop', 'shims', 'git.exe') : '',
    ].filter(Boolean);

    for (const cand of candidates) {
      if (fs.existsSync(cand)) {
        cachedGitExec = cand;
        return cachedGitExec;
      }
    }
  }

  return 'git';
}

export async function resolveDvcCommand(customDvcPath?: string): Promise<DvcExecutable> {
  if (customDvcPath && fs.existsSync(customDvcPath)) {
    return { exe: customDvcPath, baseArgs: [], display: customDvcPath };
  }

  if (cachedDvcExec) {
    return cachedDvcExec;
  }

  // 1. Check PATH via where/which
  try {
    const whichCmd = process.platform === 'win32' ? 'where' : 'which';
    const res = await runCommand(whichCmd, ['dvc'], { timeoutMs: 4000 });
    if (res.code === 0) {
      const firstLine = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (firstLine && fs.existsSync(firstLine)) {
        cachedDvcExec = { exe: firstLine, baseArgs: [], display: firstLine };
        return cachedDvcExec;
      }
    }
  } catch {
    // ignore
  }

  // 2. Check common Windows locations (Python Scripts, user Scripts, standalone DVC)
  if (process.platform === 'win32') {
    const candidates: string[] = [
      'C:\\Program Files (x86)\\DVC\\dvc.exe',
      'C:\\Program Files\\DVC\\dvc.exe',
    ];

    try {
      const pyPaths = await runCommand('where', ['python'], { timeoutMs: 4000 });
      if (pyPaths.code === 0) {
        for (const line of pyPaths.stdout.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (trimmed) {
            const dir = path.dirname(trimmed);
            candidates.push(path.join(dir, 'Scripts', 'dvc.exe'));
          }
        }
      }
    } catch {
      // ignore
    }

    if (process.env.APPDATA) {
      for (const ver of ['Python313', 'Python312', 'Python311', 'Python310']) {
        candidates.push(path.join(process.env.APPDATA, 'Python', ver, 'Scripts', 'dvc.exe'));
      }
    }

    for (const cand of candidates) {
      if (fs.existsSync(cand)) {
        cachedDvcExec = { exe: cand, baseArgs: [], display: cand };
        return cachedDvcExec;
      }
    }
  }

  // 3. Fallback to `python -m dvc`
  try {
    const pyCheck = await runCommand('python', ['-m', 'dvc', '--version'], { timeoutMs: 10000 });
    if (pyCheck.code === 0) {
      cachedDvcExec = { exe: 'python', baseArgs: ['-m', 'dvc'], display: 'python -m dvc' };
      return cachedDvcExec;
    }
  } catch {
    // ignore
  }

  throw new Error('未找到 DVC 可执行程序。请确认已安装 dvc[gdrive] 或在设置中指定 dvc.exe 路径。');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(idx === 0 ? 0 : 1) : val.toFixed(2)} ${units[idx]}`;
}
