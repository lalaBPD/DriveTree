import fs from 'node:fs';
import path from 'node:path';
import {
  BranchInfo,
  CommandResult,
  CommitFileItem,
  CommitRecord,
  GitStatusResult,
  RemoteInfo,
  RepoSummary,
  WorkingFileItem,
} from '../types';
import { formatBytes, resolveGitCommand, runCommand } from './runner';

const GIT_BASE = ['-c', 'core.quotepath=false', '-c', 'i18n.logOutputEncoding=utf-8'];

export function ensureDirExists(dirPath: string): void {
  if (!dirPath || fs.existsSync(dirPath)) return;
  fs.mkdirSync(dirPath, { recursive: true });
}

async function git(cwd: string | undefined, args: string[], onOutput?: (chunk: string) => void): Promise<CommandResult> {
  const gitExe = await resolveGitCommand();
  return runCommand(gitExe, [...GIT_BASE, ...args], { cwd, onOutput });
}

export async function getGitVersion(): Promise<string | null> {
  try {
    const gitExe = await resolveGitCommand();
    const res = await runCommand(gitExe, ['--version'], { timeoutMs: 5000 });
    if (res.code === 0) {
      return res.stdout.trim().replace(/^git version\s*/i, '');
    }
    return null;
  } catch {
    return null;
  }
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  if (!cwd || !fs.existsSync(cwd)) return false;
  try {
    const res = await git(cwd, ['rev-parse', '--is-inside-work-tree']);
    return res.code === 0 && res.stdout.trim() === 'true';
  } catch {
    return false;
  }
}

export async function getRepoSummary(cwd: string): Promise<RepoSummary> {
  const name = path.basename(cwd) || cwd;
  const valid = await isGitRepo(cwd);
  if (!valid) {
    return {
      path: cwd,
      name,
      isGitRepo: false,
      currentBranch: '',
      branches: [],
      tags: [],
      remotes: [],
    };
  }

  let currentBranch = '';
  const headRes = await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (headRes.code === 0) {
    currentBranch = headRes.stdout.trim();
    if (currentBranch === 'HEAD') {
      const shaRes = await git(cwd, ['rev-parse', '--short', 'HEAD']);
      currentBranch = shaRes.code === 0 ? `detached@${shaRes.stdout.trim()}` : 'HEAD (detached)';
    }
  }

  const branches: BranchInfo[] = [];
  const brRes = await git(cwd, [
    'for-each-ref',
    '--format=%(HEAD)%09%(refname:short)%09%(upstream:short)%09%(upstream:track,nobracket)',
    'refs/heads',
  ]);
  if (brRes.code === 0) {
    for (const line of brRes.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [headMark, bName, upstream, track] = line.split('\t');
      let ahead = 0;
      let behind = 0;
      if (track) {
        const aheadMatch = track.match(/ahead (\d+)/);
        const behindMatch = track.match(/behind (\d+)/);
        if (aheadMatch) ahead = Number(aheadMatch[1]);
        if (behindMatch) behind = Number(behindMatch[1]);
      }
      branches.push({
        name: bName,
        isCurrent: headMark.trim() === '*',
        upstream: upstream || undefined,
        ahead,
        behind,
      });
    }
  }

  const tags: string[] = [];
  const tagRes = await git(cwd, ['tag', '--sort=-creatordate']);
  if (tagRes.code === 0) {
    for (const line of tagRes.stdout.split(/\r?\n/)) {
      const t = line.trim();
      if (t) tags.push(t);
    }
  }

  const remotes: RemoteInfo[] = [];
  const remRes = await git(cwd, ['remote', '-v']);
  if (remRes.code === 0) {
    const seen = new Set<string>();
    for (const line of remRes.stdout.split(/\r?\n/)) {
      const match = line.match(/^(\S+)\s+(\S+)\s+\(fetch\)/);
      if (match && !seen.has(match[1])) {
        seen.add(match[1]);
        remotes.push({ name: match[1], url: match[2], kind: 'git' });
      }
    }
  }

  return {
    path: cwd,
    name,
    isGitRepo: true,
    currentBranch: currentBranch || 'main',
    branches,
    tags,
    remotes,
  };
}

export interface DriveSyncState {
  remoteUrl?: string;
  bundleFileId?: string;
  bundleSizeBytes?: number;
  syncedAt?: string;
  syncedShas: string[];
}

export function readDriveSyncState(cwd: string): DriveSyncState {
  const statePath = path.join(cwd, '.git', 'drivetree-drive-sync.json');
  try {
    if (!fs.existsSync(statePath)) {
      return { syncedShas: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf-8')) as Partial<DriveSyncState>;
    return {
      remoteUrl: typeof parsed.remoteUrl === 'string' ? parsed.remoteUrl : undefined,
      bundleFileId: typeof parsed.bundleFileId === 'string' ? parsed.bundleFileId : undefined,
      bundleSizeBytes: typeof parsed.bundleSizeBytes === 'number' ? parsed.bundleSizeBytes : undefined,
      syncedAt: typeof parsed.syncedAt === 'string' ? parsed.syncedAt : undefined,
      syncedShas: Array.isArray(parsed.syncedShas)
        ? parsed.syncedShas.filter((s): s is string => typeof s === 'string')
        : [],
    };
  } catch {
    return { syncedShas: [] };
  }
}

export function writeDriveSyncState(cwd: string, data: DriveSyncState): void {
  const statePath = path.join(cwd, '.git', 'drivetree-drive-sync.json');
  ensureDirExists(path.dirname(statePath));
  fs.writeFileSync(statePath, JSON.stringify(data, null, 2), 'utf-8');
}

function hasGDriveDvcConfig(cwd: string): boolean {
  const cfgPath = path.join(cwd, '.dvc', 'config');
  try {
    if (!fs.existsSync(cfgPath)) return false;
    return fs.readFileSync(cfgPath, 'utf-8').includes('gdrive://');
  } catch {
    return false;
  }
}

export async function getAllCommitShas(cwd: string): Promise<string[]> {
  const res = await git(cwd, ['rev-list', '--all']);
  if (res.code !== 0) return [];
  return res.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

export async function getAllCommitSummaries(
  cwd: string
): Promise<Array<{ sha: string; shortSha: string; message: string }>> {
  const res = await git(cwd, ['log', '--all', '--format=%H%x1f%h%x1f%s']);
  if (res.code !== 0) return [];
  const list: Array<{ sha: string; shortSha: string; message: string }> = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [sha, shortSha, message] = line.split('\x1f');
    if (!sha) continue;
    list.push({ sha, shortSha: shortSha || sha.slice(0, 7), message: message || '(no message)' });
  }
  return list;
}

export async function createGitBundle(cwd: string, bundlePath: string): Promise<CommandResult> {
  ensureDirExists(path.dirname(bundlePath));
  if (fs.existsSync(bundlePath)) fs.rmSync(bundlePath, { force: true });
  return git(cwd, ['bundle', 'create', bundlePath, 'HEAD', '--all']);
}

export async function fetchAndMergeBundle(cwd: string, bundlePath: string): Promise<CommandResult> {
  const fetchRes = await git(cwd, ['fetch', bundlePath, '+refs/heads/*:refs/remotes/gdrive/*']);
  if (fetchRes.code !== 0) return fetchRes;

  const headRes = await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch = headRes.code === 0 ? headRes.stdout.trim() : 'main';
  const targetRef = `refs/remotes/gdrive/${branch}`;
  const refCheck = await git(cwd, ['rev-parse', '--verify', targetRef]);
  if (refCheck.code !== 0) {
    return fetchRes;
  }

  const hasHead = await git(cwd, ['rev-parse', '--verify', 'HEAD']);
  if (hasHead.code !== 0) {
    return git(cwd, ['checkout', '-B', branch, targetRef]);
  }
  const ffRes = await git(cwd, ['merge', '--ff-only', targetRef]);
  if (ffRes.code === 0) return ffRes;
  return git(cwd, ['merge', targetRef]);
}

export async function getUnpushedCommits(cwd: string): Promise<{
  hasRemotes: boolean;
  unpushedShas: Set<string>;
  unpushedList: Array<{ shortSha: string; message: string }>;
}> {
  const remRes = await git(cwd, ['remote']);
  const hasRemotes = remRes.code === 0 && remRes.stdout.trim().length > 0;
  const unpushedShas = new Set<string>();
  const unpushedList: Array<{ shortSha: string; message: string }> = [];

  if (!hasRemotes) {
    return { hasRemotes: false, unpushedShas, unpushedList };
  }

  const res = await git(cwd, ['log', '--branches', '--not', '--remotes', '--format=%H%x1f%h%x1f%s']);
  if (res.code === 0) {
    for (const line of res.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [sha, shortSha, message] = line.split('\x1f');
      if (!sha) continue;
      unpushedShas.add(sha);
      unpushedList.push({
        shortSha: shortSha || sha.slice(0, 7),
        message: message || '(no message)',
      });
    }
  }

  return { hasRemotes, unpushedShas, unpushedList };
}

export async function getCommitLog(cwd: string, limit = 150): Promise<CommitRecord[]> {
  const [res, unpushedInfo] = await Promise.all([
    git(cwd, [
      'log',
      '--all',
      '--topo-order',
      `--max-count=${limit}`,
      '--format=%x1e%H%x1f%h%x1f%P%x1f%an%x1f%ar%x1f%s%x1f%D',
      '--name-status',
    ]),
    getUnpushedCommits(cwd),
  ]);

  if (res.code !== 0) {
    // Empty repository without commits
    if (/does not have any commits yet|bad default revision/i.test(res.stderr)) {
      return [];
    }
    throw new Error(res.stderr || 'Failed to read git log');
  }

  const driveSync = readDriveSyncState(cwd);
  const driveSyncedSet = new Set(driveSync.syncedShas);
  const hasGDrive = hasGDriveDvcConfig(cwd);

  const records: CommitRecord[] = [];
  const chunks = res.stdout.split('\x1e').filter((c) => c.trim().length > 0);

  for (const chunk of chunks) {
    const lines = chunk.split(/\r?\n/);
    const header = lines[0] ?? '';
    const [sha, shortSha, parentsRaw, author, relativeTime, message, refsRaw] = header.split('\x1f');
    if (!sha) continue;

    const parents = parentsRaw ? parentsRaw.trim().split(/\s+/).filter(Boolean) : [];
    const refs = refsRaw
      ? refsRaw
          .split(',')
          .map((r) => r.trim())
          .filter(Boolean)
          .map((r) => r.replace(/^tag:\s*/, 'tag: '))
      : [];

    const files: CommitFileItem[] = [];
    const dvcFiles: string[] = [];

    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line) continue;
      const parts = line.split('\t');
      if (parts.length < 2) continue;
      const statusChar = (parts[0][0] || 'M') as CommitFileItem['status'];
      const filePath = parts[parts.length - 1];
      const isDvcPointer = filePath.endsWith('.dvc');
      if (isDvcPointer) dvcFiles.push(filePath);
      files.push({
        path: filePath,
        status: ['A', 'M', 'D', 'R', 'C', 'T'].includes(statusChar) ? statusChar : 'M',
        isDvcPointer,
      });
    }

    const isGitPushed = unpushedInfo.hasRemotes && !unpushedInfo.unpushedShas.has(sha);
    const isDrivePushed = driveSyncedSet.has(sha);

    let gitSyncState: CommitRecord['gitSyncState'];
    let syncTarget: CommitRecord['syncTarget'];
    if (isGitPushed && isDrivePushed) {
      gitSyncState = 'pushed';
      syncTarget = 'both';
    } else if (isGitPushed) {
      gitSyncState = 'pushed';
      syncTarget = 'git';
    } else if (isDrivePushed) {
      gitSyncState = 'pushed';
      syncTarget = 'gdrive';
    } else if (unpushedInfo.hasRemotes || hasGDrive) {
      gitSyncState = 'unpushed';
    } else {
      gitSyncState = 'localOnly';
    }

    records.push({
      sha,
      shortSha: shortSha || sha.slice(0, 7),
      parents,
      author: author || 'Unknown',
      relativeTime: relativeTime || '',
      message: message || '(no message)',
      refs,
      hasDvc: dvcFiles.length > 0,
      dvcFiles,
      files,
      gitSyncState,
      syncTarget,
    });
  }

  return records;
}

function getFileSizeSafe(cwd: string, relPath: string): number {
  try {
    const full = path.join(cwd, relPath);
    if (!fs.existsSync(full)) return 0;
    const stat = fs.statSync(full);
    if (stat.isFile()) return stat.size;
    if (stat.isDirectory()) {
      // Quick shallow sum for untracked directory indication
      let total = 0;
      const stack = [full];
      let visited = 0;
      while (stack.length > 0 && visited < 500) {
        const cur = stack.pop()!;
        for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
          visited += 1;
          const p = path.join(cur, entry.name);
          if (entry.isFile()) total += fs.statSync(p).size;
          else if (entry.isDirectory() && entry.name !== '.git' && entry.name !== '.dvc') stack.push(p);
        }
      }
      return total;
    }
    return 0;
  } catch {
    return 0;
  }
}

function mapStatusChar(ch: string): WorkingFileItem['statusLabel'] {
  if (ch === '?') return 'U';
  if (ch === 'A' || ch === 'M' || ch === 'D' || ch === 'R' || ch === 'C') return ch;
  return 'M';
}

export async function getWorkingStatus(cwd: string, thresholdMB = 50): Promise<GitStatusResult> {
  const res = await git(cwd, ['status', '--porcelain=v1', '-uall', '-z']);
  if (res.code !== 0) {
    throw new Error(res.stderr || 'Failed to read git status');
  }

  const tokens = res.stdout.split('\0');
  const staged: WorkingFileItem[] = [];
  const unstaged: WorkingFileItem[] = [];
  const thresholdBytes = thresholdMB * 1024 * 1024;

  let i = 0;
  while (i < tokens.length) {
    const entry = tokens[i];
    i += 1;
    if (!entry || entry.length < 4) continue;

    const x = entry[0];
    const y = entry[1];
    const filePath = entry.slice(3);

    // Rename or copy in porcelain -z adds an extra NUL token for original path
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      i += 1;
    }

    const isDvcPointer = filePath.endsWith('.dvc');
    const sizeBytes = y === 'D' || x === 'D' ? 0 : getFileSizeSafe(cwd, filePath);
    const sizeFormatted = formatBytes(sizeBytes);
    const isLarge = !isDvcPointer && sizeBytes >= thresholdBytes;

    if (x === '?' && y === '?') {
      unstaged.push({
        path: filePath,
        indexStatus: x,
        worktreeStatus: y,
        statusLabel: 'U',
        sizeBytes,
        sizeFormatted,
        isLarge,
        isDvcPointer,
      });
      continue;
    }

    if (x !== ' ' && x !== '?') {
      staged.push({
        path: filePath,
        indexStatus: x,
        worktreeStatus: y,
        statusLabel: mapStatusChar(x),
        sizeBytes,
        sizeFormatted,
        isLarge,
        isDvcPointer,
      });
    }

    if (y !== ' ') {
      unstaged.push({
        path: filePath,
        indexStatus: x,
        worktreeStatus: y,
        statusLabel: mapStatusChar(y),
        sizeBytes,
        sizeFormatted,
        isLarge,
        isDvcPointer,
      });
    }
  }

  return { staged, unstaged };
}

export async function getWorkingFileDiff(cwd: string, filePath: string, staged: boolean): Promise<string> {
  const fullPath = path.join(cwd, filePath);
  if (!staged) {
    const st = await git(cwd, ['status', '--porcelain=v1', '--', filePath]);
    if (st.stdout.startsWith('??')) {
      if (!fs.existsSync(fullPath)) return '(文件不存在)';
      const stat = fs.statSync(fullPath);
      if (stat.size > 512 * 1024) {
        return `@@ 未追踪的大文件 (${formatBytes(stat.size)}) @@\n提示：请勿直接提交大文件到 Git，可点击右侧「一键转交 DVC 追踪」存至 Google Drive。`;
      }
      const buf = fs.readFileSync(fullPath);
      if (buf.includes(0)) return '(二进制文件，无法显示文本 Diff)';
      const lines = buf.toString('utf-8').split(/\r?\n/).slice(0, 200);
      return [`@@ 新增未追踪文件: ${filePath} @@`, ...lines.map((l) => `+${l}`)].join('\n');
    }
  }

  const args = staged ? ['diff', '--cached', '--', filePath] : ['diff', '--', filePath];
  const res = await git(cwd, args);
  return res.stdout.trim() || res.stderr.trim() || '(无文本差异或为二进制文件)';
}

export async function getCommitFileDiff(cwd: string, sha: string, filePath: string): Promise<string> {
  const res = await git(cwd, ['show', '--format=', '--patch', sha, '--', filePath]);
  return res.stdout.trim() || res.stderr.trim() || '(无文本差异或为二进制文件)';
}

export async function getFileAtCommit(cwd: string, sha: string, filePath: string): Promise<string | null> {
  const res = await git(cwd, ['show', `${sha}:${filePath.replace(/\\/g, '/')}`]);
  if (res.code !== 0) return null;
  return res.stdout;
}

export function chunkFilePaths(files: string[], maxChars = 8000, maxItems = 100): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];
  let currentChars = 0;

  for (const file of files) {
    const cost = file.length + 3; // path + quotes/space overhead
    if (
      current.length > 0 &&
      (current.length >= maxItems || currentChars + cost > maxChars)
    ) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(file);
    currentChars += cost;
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

export async function stageFiles(cwd: string, files: string[]): Promise<CommandResult> {
  if (files.length === 0) return { code: 0, stdout: '', stderr: '' };
  let combinedOut = '';
  for (const batch of chunkFilePaths(files)) {
    const res = await git(cwd, ['add', '--', ...batch]);
    if (res.stdout) combinedOut += res.stdout;
    if (res.code !== 0) return res;
  }
  return { code: 0, stdout: combinedOut, stderr: '' };
}

export async function unstageFiles(cwd: string, files: string[]): Promise<CommandResult> {
  if (files.length === 0) return { code: 0, stdout: '', stderr: '' };
  const hasHeadRes = await git(cwd, ['rev-parse', '--verify', 'HEAD']);
  const hasHead = hasHeadRes.code === 0;
  let combinedOut = '';
  for (const batch of chunkFilePaths(files)) {
    const args = hasHead
      ? ['reset', 'HEAD', '--', ...batch]
      : ['rm', '--cached', '-r', '--', ...batch];
    const res = await git(cwd, args);
    if (res.stdout) combinedOut += res.stdout;
    if (res.code !== 0) return res;
  }
  return { code: 0, stdout: combinedOut, stderr: '' };
}

export async function commitChanges(cwd: string, message: string): Promise<CommandResult> {
  return git(cwd, ['commit', '-m', message]);
}

export async function checkoutTarget(cwd: string, target: string): Promise<CommandResult> {
  return git(cwd, ['checkout', target]);
}

export async function createBranch(cwd: string, name: string): Promise<CommandResult> {
  return git(cwd, ['checkout', '-b', name]);
}

export async function mergeBranch(cwd: string, sourceBranch: string): Promise<CommandResult> {
  return git(cwd, ['merge', sourceBranch]);
}

export async function fetchRemote(cwd: string, onOutput?: (chunk: string) => void): Promise<CommandResult> {
  return git(cwd, ['fetch', '--all', '--prune'], onOutput);
}

export async function pullRemote(cwd: string, onOutput?: (chunk: string) => void): Promise<CommandResult> {
  return git(cwd, ['pull'], onOutput);
}

export async function pushRemote(cwd: string, onOutput?: (chunk: string) => void): Promise<CommandResult> {
  const cur = await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch = cur.stdout.trim() || 'main';
  const up = await git(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  if (up.code !== 0) {
    return git(cwd, ['push', '-u', 'origin', branch], onOutput);
  }
  return git(cwd, ['push'], onOutput);
}

export async function initRepo(cwd: string): Promise<CommandResult> {
  ensureDirExists(cwd);
  return git(cwd, ['init', '-b', 'main']);
}

export async function cloneRepo(
  url: string,
  targetDir: string,
  onOutput?: (chunk: string) => void
): Promise<CommandResult> {
  const parent = path.dirname(targetDir);
  ensureDirExists(parent);
  return git(parent, ['clone', url, targetDir], onOutput);
}

export async function cloneRepoFromBundle(
  bundlePath: string,
  targetDir: string,
  onOutput?: (chunk: string) => void
): Promise<CommandResult> {
  if (fs.existsSync(targetDir)) {
    const stat = fs.statSync(targetDir);
    if (!stat.isDirectory()) {
      return { code: 1, stdout: '', stderr: '目标路径已存在且不是文件夹，请更换保存路径。' };
    }
    if (fs.readdirSync(targetDir).length > 0) {
      return { code: 1, stdout: '', stderr: '目标目录已存在且不为空，请选择空目录或输入新的子文件夹路径。' };
    }
  }

  const parent = path.dirname(targetDir);
  ensureDirExists(parent);

  const cloneRes = await git(parent, ['clone', bundlePath, targetDir], onOutput);
  if (cloneRes.code !== 0) return cloneRes;

  const [localBrRes, remoteBrRes] = await Promise.all([
    git(targetDir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']),
    git(targetDir, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin']),
  ]);

  const localBranches = new Set(
    (localBrRes.code === 0 ? localBrRes.stdout : '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  );

  if (remoteBrRes.code === 0) {
    for (const line of remoteBrRes.stdout.split(/\r?\n/)) {
      const ref = line.trim();
      if (!ref || ref === 'origin' || ref === 'origin/HEAD') continue;
      if (!ref.startsWith('origin/')) continue;
      const bName = ref.slice('origin/'.length);
      if (!bName || localBranches.has(bName)) continue;
      const brRes = await git(targetDir, ['branch', bName, `refs/remotes/origin/${bName}`]);
      if (brRes.code === 0) {
        localBranches.add(bName);
      }
    }
  }

  // Fallback for legacy bundles created with `--all` only (without explicit HEAD ref)
  const headCheck = await git(targetDir, ['rev-parse', '--verify', 'HEAD']);
  if (headCheck.code !== 0) {
    const candidates = Array.from(localBranches);
    const preferred =
      candidates.find((b) => b === 'main') ||
      candidates.find((b) => b === 'master') ||
      candidates[0];
    if (preferred) {
      const coRes = await git(targetDir, ['checkout', preferred], onOutput);
      if (coRes.code !== 0) return coRes;
    }
  }

  // Remove the temporary bundle file remote so pure Google Drive mode stays clean
  await git(targetDir, ['remote', 'remove', 'origin']);

  return {
    code: 0,
    stdout: cloneRes.stdout || '已从 Google Drive Git 仓库包还原全部提交与分支。',
    stderr: cloneRes.stderr,
  };
}

export async function setOriginRemote(cwd: string, url: string): Promise<CommandResult> {
  const check = await git(cwd, ['remote', 'get-url', 'origin']);
  if (check.code === 0) {
    return git(cwd, ['remote', 'set-url', 'origin', url]);
  }
  return git(cwd, ['remote', 'add', 'origin', url]);
}
