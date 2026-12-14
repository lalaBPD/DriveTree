import fs from 'node:fs';
import path from 'node:path';
import type {
  AppUpdateCheckResult,
  AppUpdateCommit,
  AppUpdatePerformResult,
  CommandResult,
} from '../types';
import { resolveGitCommand, runCommand } from './runner';

const GIT_BASE = ['-c', 'core.quotepath=false', '-c', 'i18n.logOutputEncoding=utf-8'];

async function gitApp(
  cwd: string,
  args: string[],
  options?: { onOutput?: (chunk: string) => void; timeoutMs?: number }
): Promise<CommandResult> {
  const gitExe = await resolveGitCommand();
  return runCommand(gitExe, [...GIT_BASE, ...args], {
    cwd,
    onOutput: options?.onOutput,
    timeoutMs: options?.timeoutMs,
  });
}

async function runNpm(
  cwd: string,
  npmArgs: string[],
  onOutput?: (chunk: string) => void
): Promise<CommandResult> {
  if (process.platform === 'win32') {
    const comspec = process.env.ComSpec || 'cmd.exe';
    return runCommand(comspec, ['/d', '/s', '/c', `npm ${npmArgs.join(' ')}`], {
      cwd,
      onOutput,
      timeoutMs: 300000,
    });
  }
  return runCommand('npm', npmArgs, {
    cwd,
    onOutput,
    timeoutMs: 300000,
  });
}

async function inspectLocalRepo(appRoot: string): Promise<{
  isGitRepo: boolean;
  branch: string;
  currentSha: string;
  currentSubject: string;
  currentDate: string;
  remoteUrl: string;
  hasLocalChanges: boolean;
}> {
  if (!appRoot || !fs.existsSync(appRoot)) {
    return {
      isGitRepo: false,
      branch: '',
      currentSha: '',
      currentSubject: '',
      currentDate: '',
      remoteUrl: '',
      hasLocalChanges: false,
    };
  }

  const validRes = await gitApp(appRoot, ['rev-parse', '--is-inside-work-tree'], { timeoutMs: 5000 });
  if (validRes.code !== 0 || validRes.stdout.trim() !== 'true') {
    return {
      isGitRepo: false,
      branch: '',
      currentSha: '',
      currentSubject: '',
      currentDate: '',
      remoteUrl: '',
      hasLocalChanges: false,
    };
  }

  const [branchRes, shaRes, logRes, remoteRes, statusRes] = await Promise.all([
    gitApp(appRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], { timeoutMs: 5000 }),
    gitApp(appRoot, ['rev-parse', '--short', 'HEAD'], { timeoutMs: 5000 }),
    gitApp(appRoot, ['log', '-1', '--format=%s%x1f%ar'], { timeoutMs: 5000 }),
    gitApp(appRoot, ['remote', 'get-url', 'origin'], { timeoutMs: 5000 }),
    gitApp(appRoot, ['status', '--porcelain'], { timeoutMs: 5000 }),
  ]);

  const branch = branchRes.code === 0 ? branchRes.stdout.trim() : '';
  const currentSha = shaRes.code === 0 ? shaRes.stdout.trim() : '';
  const [currentSubject = '', currentDate = ''] = (logRes.code === 0 ? logRes.stdout.trim() : '').split('\x1f');
  const remoteUrl = remoteRes.code === 0 ? remoteRes.stdout.trim() : '';
  const hasLocalChanges = statusRes.code === 0 && statusRes.stdout.trim().length > 0;

  return {
    isGitRepo: true,
    branch,
    currentSha,
    currentSubject,
    currentDate,
    remoteUrl,
    hasLocalChanges,
  };
}

export async function checkAppUpdate(appRoot: string): Promise<AppUpdateCheckResult> {
  const local = await inspectLocalRepo(appRoot);
  if (!local.isGitRepo) {
    return {
      ok: false,
      ...local,
      appRoot,
      behindCount: 0,
      aheadCount: 0,
      incomingCommits: [],
      error: '当前运行目录不是 Git 仓库（可能运行在打包目录中），请通过 git clone 源码运行以使用 Git 一键更新。',
    };
  }

  if (!local.remoteUrl) {
    return {
      ok: false,
      ...local,
      appRoot,
      behindCount: 0,
      aheadCount: 0,
      incomingCommits: [],
      error: '未检测到 origin 远端地址，无法检查 Git 更新。',
    };
  }

  const fetchRes = await gitApp(appRoot, ['fetch', 'origin'], { timeoutMs: 20000 });
  if (fetchRes.code !== 0) {
    return {
      ok: false,
      ...local,
      appRoot,
      behindCount: 0,
      aheadCount: 0,
      incomingCommits: [],
      error: fetchRes.stderr.trim() || fetchRes.stdout.trim() || '连接 GitHub 远端失败，请检查网络或代理设置。',
    };
  }

  const targetBranch = local.branch && local.branch !== 'HEAD' ? local.branch : 'main';
  const upstreamRef = `origin/${targetBranch}`;
  const verifyUp = await gitApp(appRoot, ['rev-parse', '--verify', upstreamRef], { timeoutMs: 5000 });
  if (verifyUp.code !== 0) {
    return {
      ok: false,
      ...local,
      appRoot,
      behindCount: 0,
      aheadCount: 0,
      incomingCommits: [],
      error: `远端未找到分支 ${upstreamRef}。`,
    };
  }

  const [behindRes, aheadRes, logRes] = await Promise.all([
    gitApp(appRoot, ['rev-list', '--count', `HEAD..${upstreamRef}`], { timeoutMs: 5000 }),
    gitApp(appRoot, ['rev-list', '--count', `${upstreamRef}..HEAD`], { timeoutMs: 5000 }),
    gitApp(
      appRoot,
      ['log', `HEAD..${upstreamRef}`, '--max-count=15', '--format=%h%x1f%s%x1f%ar'],
      { timeoutMs: 5000 }
    ),
  ]);

  const behindCount = behindRes.code === 0 ? Number(behindRes.stdout.trim()) || 0 : 0;
  const aheadCount = aheadRes.code === 0 ? Number(aheadRes.stdout.trim()) || 0 : 0;

  const incomingCommits: AppUpdateCommit[] = [];
  if (logRes.code === 0 && logRes.stdout.trim()) {
    for (const line of logRes.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [shortSha, subject, relativeTime] = line.split('\x1f');
      if (shortSha) {
        incomingCommits.push({
          shortSha: shortSha.trim(),
          subject: (subject || '').trim(),
          relativeTime: (relativeTime || '').trim(),
        });
      }
    }
  }

  return {
    ok: true,
    ...local,
    appRoot,
    behindCount,
    aheadCount,
    incomingCommits,
  };
}

export async function performAppUpdate(
  appRoot: string,
  options?: {
    skipBuild?: boolean;
    onStage?: (label: string, percent: number) => void;
    onOutput?: (chunk: string) => void;
  }
): Promise<AppUpdatePerformResult> {
  const local = await inspectLocalRepo(appRoot);
  const oldSha = local.currentSha;

  if (!local.isGitRepo) {
    const err = '当前目录不是 Git 仓库，无法执行 Git 版本更新。';
    return { ok: false, updated: false, oldSha, newSha: oldSha, installedDeps: false, needsRestart: false, message: err, error: err };
  }

  if (local.hasLocalChanges) {
    const err = '检测到 DriveTree 安装目录存在未提交的本地修改，为防覆盖请先清理或提交后再更新。';
    return { ok: false, updated: false, oldSha, newSha: oldSha, installedDeps: false, needsRestart: false, message: err, error: err };
  }

  if (!local.branch || local.branch === 'HEAD') {
    const err = '当前处于游离 HEAD 状态，请先切换到 main 分支后再执行自动更新。';
    return { ok: false, updated: false, oldSha, newSha: oldSha, installedDeps: false, needsRestart: false, message: err, error: err };
  }

  options?.onStage?.('正在从远端抓取最新版本...', 15);
  const fetchRes = await gitApp(appRoot, ['fetch', 'origin'], {
    onOutput: options?.onOutput,
    timeoutMs: 30000,
  });
  if (fetchRes.code !== 0) {
    const err = fetchRes.stderr.trim() || fetchRes.stdout.trim() || '抓取远端更新失败。';
    return { ok: false, updated: false, oldSha, newSha: oldSha, installedDeps: false, needsRestart: false, message: err, error: err };
  }

  options?.onStage?.('正在快进合并最新代码 (git pull --ff-only)...', 35);
  const pullRes = await gitApp(appRoot, ['pull', '--ff-only', 'origin', local.branch], {
    onOutput: options?.onOutput,
    timeoutMs: 30000,
  });
  if (pullRes.code !== 0) {
    const err = pullRes.stderr.trim() || pullRes.stdout.trim() || '快进合并失败，本地分支可能与远端存在分叉。';
    return { ok: false, updated: false, oldSha, newSha: oldSha, installedDeps: false, needsRestart: false, message: err, error: err };
  }

  const newShaRes = await gitApp(appRoot, ['rev-parse', '--short', 'HEAD'], { timeoutMs: 5000 });
  const newSha = newShaRes.code === 0 ? newShaRes.stdout.trim() : oldSha;

  if (newSha === oldSha) {
    return {
      ok: true,
      updated: false,
      oldSha,
      newSha,
      installedDeps: false,
      needsRestart: false,
      message: '当前已是最新版本，无需更新。',
    };
  }

  let installedDeps = false;
  if (!options?.skipBuild) {
    const diffRes = await gitApp(appRoot, ['diff', '--name-only', oldSha, newSha], { timeoutMs: 5000 });
    const changedFiles = diffRes.code === 0
      ? diffRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      : [];
    const depsChanged = changedFiles.some((f) => f === 'package.json' || f === 'package-lock.json');

    if (depsChanged) {
      options?.onStage?.('检测到依赖变更，正在运行 npm install...', 55);
      const installRes = await runNpm(appRoot, ['install'], options?.onOutput);
      if (installRes.code !== 0) {
        const err = installRes.stderr.trim() || installRes.stdout.trim() || 'npm install 执行失败。';
        return { ok: false, updated: true, oldSha, newSha, installedDeps: false, needsRestart: false, message: err, error: err };
      }
      installedDeps = true;
    }

    if (fs.existsSync(path.join(appRoot, 'package.json'))) {
      options?.onStage?.('正在重新编译前端与主进程 (npm run build)...', 78);
      const buildRes = await runNpm(appRoot, ['run', 'build'], options?.onOutput);
      if (buildRes.code !== 0) {
        const err = buildRes.stderr.trim() || buildRes.stdout.trim() || 'npm run build 构建失败。';
        return { ok: false, updated: true, oldSha, newSha, installedDeps, needsRestart: false, message: err, error: err };
      }
    }
  }

  options?.onStage?.('DriveTree 更新完成', 100);
  return {
    ok: true,
    updated: true,
    oldSha,
    newSha,
    installedDeps,
    needsRestart: !options?.skipBuild,
    message: `已更新至 ${newSha}${installedDeps ? '（含依赖更新）' : ''}`,
  };
}
