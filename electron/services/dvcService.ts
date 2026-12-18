import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import {
  CommandResult,
  DvcAssetItem,
  DvcFileMeta,
  DvcInfo,
  DvcRemoteConfigInfo,
  GDriveCloneAuthOptions,
  GDriveCloneOptions,
  GDriveDefaultPreset,
  GDriveRemoteConfig,
  GDriveRemoteRepoEntry,
} from '../types';
import {
  cloneRepoFromBundle,
  createGitBundle,
  fetchAndMergeBundle,
  getAllCommitShas,
  getFileAtCommit,
  getGitVersion,
  stageFiles,
  writeDriveSyncState,
} from './gitService';
import { formatBytes, resolveDvcCommand, runCommand } from './runner';

async function dvc(
  cwd: string | undefined,
  args: string[],
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<CommandResult> {
  const exec = await resolveDvcCommand(customDvcPath);
  return runCommand(exec.exe, [...exec.baseArgs, ...args], { cwd, onOutput });
}

export function extractGDriveFolderId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('gdrive://')) {
    return trimmed.slice('gdrive://'.length).split(/[/?#]/)[0].trim();
  }
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch) {
    return folderMatch[1];
  }
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch) {
    return idParamMatch[1];
  }
  return trimmed;
}

export function normalizeGDriveSubpath(subpath?: string): string {
  if (!subpath) return '';
  return subpath
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && s !== '.' && s !== '..')
    .join('/');
}

export function buildGDriveRemoteUrl(folderInput: string, subpath?: string): string {
  const folderId = extractGDriveFolderId(folderInput);
  if (!folderId) return '';
  const cleanSub = normalizeGDriveSubpath(subpath);
  return cleanSub ? `gdrive://${folderId}/${cleanSub}` : `gdrive://${folderId}`;
}

export function parseGDriveRemoteUrl(url: string): { folderId: string; subpath: string } {
  const trimmed = url.trim();
  if (trimmed.startsWith('gdrive://')) {
    const rest = trimmed.slice('gdrive://'.length).trim();
    const slashIdx = rest.indexOf('/');
    if (slashIdx === -1) {
      return { folderId: rest.split(/[?#]/)[0].trim(), subpath: '' };
    }
    return {
      folderId: rest.slice(0, slashIdx).trim(),
      subpath: normalizeGDriveSubpath(rest.slice(slashIdx + 1)),
    };
  }
  return { folderId: extractGDriveFolderId(trimmed), subpath: '' };
}

export function parseDvcYaml(yamlContent: string): DvcFileMeta | null {
  try {
    const parsed = yaml.load(yamlContent) as {
      outs?: Array<{
        path?: string;
        md5?: string;
        size?: number;
        nfiles?: number;
        hash?: string;
      }>;
    } | null;
    if (!parsed || !Array.isArray(parsed.outs) || parsed.outs.length === 0) {
      return null;
    }
    const out = parsed.outs[0];
    const sizeBytes = typeof out.size === 'number' ? out.size : 0;
    return {
      outPath: out.path ?? '',
      md5: out.md5 ?? '',
      sizeBytes,
      sizeFormatted: formatBytes(sizeBytes),
      nfiles: typeof out.nfiles === 'number' ? out.nfiles : undefined,
      hashType: out.hash ?? 'md5',
      rawYaml: yamlContent,
    };
  } catch {
    return null;
  }
}

function parseIniSections(content: string): Record<string, Record<string, string>> {
  const sections: Record<string, Record<string, string>> = {};
  let current = '';
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const secMatch = line.match(/^\[(.+)\]$/);
    if (secMatch) {
      current = secMatch[1].trim();
      if (!sections[current]) sections[current] = {};
      continue;
    }
    const eqIdx = line.indexOf('=');
    if (eqIdx > 0 && current) {
      const k = line.slice(0, eqIdx).trim();
      const v = line.slice(eqIdx + 1).trim();
      sections[current][k] = v;
    }
  }
  return sections;
}

function mergeIni(basePath: string, localPath: string): Record<string, Record<string, string>> {
  const result: Record<string, Record<string, string>> = {};
  for (const p of [basePath, localPath]) {
    if (!fs.existsSync(p)) continue;
    const parsed = parseIniSections(fs.readFileSync(p, 'utf-8'));
    for (const [sec, kv] of Object.entries(parsed)) {
      result[sec] = { ...(result[sec] || {}), ...kv };
    }
  }
  return result;
}

export async function getDvcVersion(customDvcPath?: string): Promise<string | null> {
  try {
    const exec = await resolveDvcCommand(customDvcPath);
    const res = await runCommand(exec.exe, [...exec.baseArgs, '--version'], { timeoutMs: 8000 });
    return res.code === 0 ? res.stdout.trim() : null;
  } catch {
    return null;
  }
}

export async function getDvcInfo(cwd: string, customDvcPath?: string): Promise<DvcInfo> {
  const [dvcVersion, gitVersion] = await Promise.all([
    getDvcVersion(customDvcPath),
    getGitVersion(),
  ]);

  const dvcDir = path.join(cwd, '.dvc');
  const isDvcInitialized = fs.existsSync(dvcDir);

  let hooksInstalled = false;
  const postCheckoutHook = path.join(cwd, '.git', 'hooks', 'post-checkout');
  if (fs.existsSync(postCheckoutHook)) {
    try {
      const txt = fs.readFileSync(postCheckoutHook, 'utf-8');
      hooksInstalled = txt.includes('dvc');
    } catch {
      hooksInstalled = false;
    }
  }

  let defaultRemoteName: string | null = null;
  const remotes: DvcRemoteConfigInfo[] = [];

  if (isDvcInitialized) {
    const merged = mergeIni(path.join(dvcDir, 'config'), path.join(dvcDir, 'config.local'));
    defaultRemoteName = merged['core']?.['remote'] ?? null;

    for (const [sec, kv] of Object.entries(merged)) {
      const remMatch = sec.match(/^['"]?remote\s+["']([^"']+)["']['"]?$/);
      if (!remMatch) continue;
      const name = remMatch[1];
      const url = kv['url'] ?? '';
      const isGDrive = url.startsWith('gdrive://');
      const useSa = kv['gdrive_use_service_account']?.toLowerCase() === 'true';
      const hasClientId = Boolean(kv['gdrive_client_id']);
      const hasClientSecret = Boolean(kv['gdrive_client_secret']);

      let authMode: DvcRemoteConfigInfo['authMode'] = 'other';
      if (isGDrive) {
        if (useSa) authMode = 'service_account';
        else if (hasClientId) authMode = 'custom_oauth';
        else authMode = 'default_oauth';
      }

      const clientIdPreview = kv['gdrive_client_id']
        ? `${kv['gdrive_client_id'].slice(0, 14)}...`
        : undefined;
      const parsedDrive = isGDrive ? parseGDriveRemoteUrl(url) : null;

      remotes.push({
        name,
        url,
        isDefault: name === defaultRemoteName,
        isGDrive,
        folderId: parsedDrive?.folderId || undefined,
        subpath: parsedDrive?.subpath || undefined,
        authMode,
        hasClientId,
        hasClientSecret,
        clientIdPreview,
        serviceAccountPath: kv['gdrive_service_account_json_file_path'],
        acknowledgeAbuse: kv['gdrive_acknowledge_abuse']?.toLowerCase() === 'true',
      });
    }
  }

  return {
    dvcVersion,
    gitVersion,
    isDvcInitialized,
    hooksInstalled,
    defaultRemoteName,
    remotes,
  };
}

export async function initDvc(
  cwd: string,
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<CommandResult> {
  const dvcDir = path.join(cwd, '.dvc');
  if (!fs.existsSync(dvcDir)) {
    const initRes = await dvc(cwd, ['init'], onOutput, customDvcPath);
    if (initRes.code !== 0) return initRes;
  }
  return dvc(cwd, ['install'], onOutput, customDvcPath);
}

export async function installDvcHooks(
  cwd: string,
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<CommandResult> {
  return dvc(cwd, ['install'], onOutput, customDvcPath);
}

export async function configureGDriveRemote(
  cwd: string,
  config: GDriveRemoteConfig,
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<CommandResult> {
  const gdriveUrl = buildGDriveRemoteUrl(config.folderInput, config.subpath);
  if (!gdriveUrl) {
    return { code: 1, stdout: '', stderr: '请输入有效的 Google Drive Folder ID 或链接。' };
  }

  const dvcDir = path.join(cwd, '.dvc');
  if (!fs.existsSync(dvcDir)) {
    const initRes = await initDvc(cwd, onOutput, customDvcPath);
    if (initRes.code !== 0) return initRes;
  }

  const remoteName = config.remoteName.trim() || 'mygdrive';
  let res = await dvc(cwd, ['remote', 'add', '-d', '-f', remoteName, gdriveUrl], onOutput, customDvcPath);
  if (res.code !== 0) return res;

  res = await dvc(cwd, ['remote', 'modify', remoteName, 'gdrive_acknowledge_abuse', 'true'], onOutput, customDvcPath);
  if (res.code !== 0) return res;

  if (config.authMode === 'service_account') {
    await dvc(cwd, ['remote', 'modify', '--local', remoteName, 'gdrive_use_service_account', 'true'], onOutput, customDvcPath);
    if (config.serviceAccountPath?.trim()) {
      res = await dvc(
        cwd,
        ['remote', 'modify', '--local', remoteName, 'gdrive_service_account_json_file_path', config.serviceAccountPath.trim()],
        onOutput,
        customDvcPath
      );
      if (res.code !== 0) return res;
    }
  } else {
    // Clear service account toggle if switching back to OAuth
    await dvc(cwd, ['remote', 'modify', '--local', remoteName, '-u', 'gdrive_use_service_account'], undefined, customDvcPath);
    if (config.authMode === 'custom_oauth') {
      if (config.clientId?.trim()) {
        res = await dvc(
          cwd,
          ['remote', 'modify', '--local', remoteName, 'gdrive_client_id', config.clientId.trim()],
          onOutput,
          customDvcPath
        );
        if (res.code !== 0) return res;
      }
      if (config.clientSecret?.trim()) {
        res = await dvc(
          cwd,
          ['remote', 'modify', '--local', remoteName, 'gdrive_client_secret', config.clientSecret.trim()],
          onOutput,
          customDvcPath
        );
        if (res.code !== 0) return res;
      }
    } else {
      await dvc(cwd, ['remote', 'modify', '--local', remoteName, '-u', 'gdrive_client_id'], undefined, customDvcPath);
      await dvc(cwd, ['remote', 'modify', '--local', remoteName, '-u', 'gdrive_client_secret'], undefined, customDvcPath);
    }
  }

  return { code: 0, stdout: `已成功配置 Google Drive 远端 (${remoteName} -> ${gdriveUrl})`, stderr: '' };
}

export async function trackWithDvc(
  cwd: string,
  relFilePath: string,
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<CommandResult> {
  if (!fs.existsSync(path.join(cwd, '.dvc'))) {
    const initRes = await initDvc(cwd, onOutput, customDvcPath);
    if (initRes.code !== 0) return initRes;
  }

  const addRes = await dvc(cwd, ['add', relFilePath], onOutput, customDvcPath);
  if (addRes.code !== 0) return addRes;

  const normalized = relFilePath.replace(/[\\/]+$/, '');
  const dvcPointer = `${normalized}.dvc`;
  const siblingGitignore = path.join(path.dirname(normalized), '.gitignore');
  const toStage = [dvcPointer];
  if (fs.existsSync(path.join(cwd, siblingGitignore))) {
    toStage.push(siblingGitignore);
  }
  await stageFiles(cwd, toStage);

  return addRes;
}

export async function trackMultipleWithDvc(
  cwd: string,
  relFilePaths: string[],
  onFileStart?: (filePath: string, index: number, total: number) => void,
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<CommandResult> {
  if (relFilePaths.length === 0) return { code: 0, stdout: '', stderr: '' };
  let combinedOut = '';
  for (let i = 0; i < relFilePaths.length; i += 1) {
    const filePath = relFilePaths[i];
    onFileStart?.(filePath, i + 1, relFilePaths.length);
    const res = await trackWithDvc(cwd, filePath, onOutput, customDvcPath);
    if (res.stdout) combinedOut += res.stdout;
    if (res.code !== 0) return res;
  }
  return { code: 0, stdout: combinedOut, stderr: '' };
}

const ENSURE_GDRIVE_SUBPATH_PY = `
import sys
from dvc.repo import Repo
from dvc_gdrive import GDriveFileSystem as DvcGDriveFS

cwd = sys.argv[1]
with Repo(cwd) as repo:
    remote_name = repo.config.get("core", {}).get("remote")
    if not remote_name:
        sys.exit(0)
    rcfg = dict(repo.config.get("remote", {}).get(remote_name, {}))
    url = str(rcfg.get("url", ""))
    if not url.startswith("gdrive://"):
        sys.exit(0)
    rest = url[len("gdrive://"):].strip("/")
    parts = [p for p in rest.split("/") if p]
    if len(parts) <= 1:
        sys.exit(0)
    root_id = parts[0]
    subpath = "/".join(parts[1:])
    rcfg["url"] = f"gdrive://{root_id}"
    dvc_fs = DvcGDriveFS(**rcfg)
    folder_id = dvc_fs.fs._get_item_id(f"{root_id}/{subpath}", create=True)
    print(f"Ensured Google Drive subfolder '{subpath}' (id={folder_id})")
`.trim();

export async function ensureGDriveSubpathExists(
  cwd: string,
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<CommandResult> {
  const info = await getDvcInfo(cwd, customDvcPath);
  const targetRemote =
    info.remotes.find((r) => r.isDefault) || info.remotes.find((r) => r.isGDrive);
  if (!targetRemote || !targetRemote.isGDrive || !targetRemote.subpath) {
    return { code: 0, stdout: '', stderr: '' };
  }
  onOutput?.(`正在检查并确保 Google Drive 子目录 "${targetRemote.subpath}" 存在...\n`);
  return runCommand('python', ['-c', ENSURE_GDRIVE_SUBPATH_PY, cwd], {
    cwd,
    onOutput,
  });
}

const DVC_PUSH_DETAILED_PY = `
import json
import sys
import time
from dvc.repo import Repo

cwd = sys.argv[1]
targets = json.loads(sys.argv[2])
failed = 0

with Repo(cwd) as repo:
    for dvc_file in targets:
        print("@@DT_PUSH@@" + json.dumps({"dvcFilePath": dvc_file, "status": "uploading"}, ensure_ascii=False), flush=True)
        t0 = time.perf_counter()
        try:
            transferred = repo.push(targets=[dvc_file])
            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            status = "pushed" if (transferred and transferred > 0) else "skipped"
            print("@@DT_PUSH@@" + json.dumps({"dvcFilePath": dvc_file, "status": status, "elapsedMs": elapsed_ms}, ensure_ascii=False), flush=True)
        except Exception as exc:
            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            failed += 1
            print("@@DT_PUSH@@" + json.dumps({"dvcFilePath": dvc_file, "status": "failed", "elapsedMs": elapsed_ms, "error": str(exc)}, ensure_ascii=False), flush=True)

sys.exit(1 if failed > 0 else 0)
`.trim();

export interface DvcPushFileEvent {
  dvcFilePath: string;
  status: 'uploading' | 'pushed' | 'skipped' | 'failed';
  elapsedMs?: number;
  error?: string;
}

export interface DvcPushDetailedOptions {
  targets?: string[];
  onFileEvent?: (ev: DvcPushFileEvent) => void;
  onOutput?: (chunk: string) => void;
  customDvcPath?: string;
}

async function resolvePythonForDvc(customDvcPath?: string): Promise<string> {
  try {
    const exec = await resolveDvcCommand(customDvcPath);
    if (exec.exe.toLowerCase().endsWith('dvc.exe')) {
      const siblingPy = path.join(path.dirname(exec.exe), '..', 'python.exe');
      if (fs.existsSync(siblingPy)) return siblingPy;
    }
    if (exec.exe.toLowerCase().includes('python')) {
      return exec.exe;
    }
  } catch {
    // ignore
  }
  return 'python';
}

export async function dvcPushDetailed(
  cwd: string,
  options: DvcPushDetailedOptions = {}
): Promise<CommandResult> {
  const { targets, onFileEvent, onOutput, customDvcPath } = options;
  const ensureRes = await ensureGDriveSubpathExists(cwd, onOutput, customDvcPath);
  if (ensureRes.code !== 0) {
    return ensureRes;
  }

  const targetList =
    targets && targets.length > 0
      ? targets
      : (await listDvcAssets(cwd, false, customDvcPath)).map((a) => a.dvcFilePath);

  if (targetList.length === 0) {
    return { code: 0, stdout: '当前没有需要推送的 DVC 资产。\n', stderr: '' };
  }

  const pyExe = await resolvePythonForDvc(customDvcPath);
  let lineBuf = '';
  const cleanStdoutLines: string[] = [];
  let lastFileError = '';

  const handleChunk = (chunk: string) => {
    lineBuf += chunk;
    const lines = lineBuf.split(/\r?\n/);
    lineBuf = lines.pop() ?? '';
    for (const line of lines) {
      if (line.startsWith('@@DT_PUSH@@')) {
        try {
          const ev = JSON.parse(line.slice('@@DT_PUSH@@'.length)) as DvcPushFileEvent;
          if (ev.error) lastFileError = ev.error;
          onFileEvent?.(ev);
        } catch {
          // ignore malformed marker
        }
      } else if (line.trim()) {
        cleanStdoutLines.push(line);
        onOutput?.(`${line}\n`);
      }
    }
  };

  const res = await runCommand(
    pyExe,
    ['-u', '-c', DVC_PUSH_DETAILED_PY, cwd, JSON.stringify(targetList)],
    {
      cwd,
      onOutput: handleChunk,
    }
  );

  if (lineBuf.startsWith('@@DT_PUSH@@')) {
    try {
      const ev = JSON.parse(lineBuf.slice('@@DT_PUSH@@'.length)) as DvcPushFileEvent;
      if (ev.error) lastFileError = ev.error;
      onFileEvent?.(ev);
    } catch {
      // ignore
    }
  } else if (lineBuf.trim()) {
    cleanStdoutLines.push(lineBuf);
    onOutput?.(lineBuf);
  }

  return {
    code: res.code,
    stdout: cleanStdoutLines.join('\n'),
    stderr: res.stderr || (res.code !== 0 ? lastFileError : ''),
  };
}

export async function dvcPush(
  cwd: string,
  targets?: string[],
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<CommandResult> {
  return dvcPushDetailed(cwd, { targets, onOutput, customDvcPath });
}

const GDRIVE_BUNDLE_UPLOAD_PY = `
import json
import sys
from dvc.repo import Repo
from dvc_gdrive import GDriveFileSystem as DvcGDriveFS

cwd = sys.argv[1]
bundle_path = sys.argv[2]

with Repo(cwd) as repo:
    remote_name = repo.config.get("core", {}).get("remote")
    if not remote_name:
        raise RuntimeError("No default DVC remote configured")
    rcfg = dict(repo.config.get("remote", {}).get(remote_name, {}))
    url = str(rcfg.get("url", ""))
    if not url.startswith("gdrive://"):
        raise RuntimeError(f"Default remote is not gdrive:// ({url})")
    rest = url[len("gdrive://"):].strip("/")
    parts = [p for p in rest.split("/") if p]
    root_id = parts[0]
    subpath_parts = parts[1:]
    git_subpath = "/".join(subpath_parts + ["_git"])
    rcfg["url"] = f"gdrive://{root_id}"
    dvc_fs = DvcGDriveFS(**rcfg)
    git_dir_id = dvc_fs.fs._get_item_id(f"{root_id}/{git_subpath}", create=True)
    client = dvc_fs.fs.client
    existing = client.ListFile({
        "q": f"'{git_dir_id}' in parents and title = 'repo.bundle' and trashed = false"
    }).GetList()
    if existing:
        item = client.CreateFile({"id": existing[0]["id"]})
    else:
        item = client.CreateFile({"title": "repo.bundle", "parents": [{"id": git_dir_id}]})
    item.SetContentFile(bundle_path)
    item.Upload()
    print(json.dumps({"fileId": item["id"], "remotePath": f"{url.rstrip('/')}/_git/repo.bundle"}, ensure_ascii=False))
`.trim();

const GDRIVE_BUNDLE_DOWNLOAD_PY = `
import json
import sys
from dvc.repo import Repo
from dvc_gdrive import GDriveFileSystem as DvcGDriveFS

cwd = sys.argv[1]
dest_path = sys.argv[2]

with Repo(cwd) as repo:
    remote_name = repo.config.get("core", {}).get("remote")
    if not remote_name:
        raise RuntimeError("No default DVC remote configured")
    rcfg = dict(repo.config.get("remote", {}).get(remote_name, {}))
    url = str(rcfg.get("url", ""))
    if not url.startswith("gdrive://"):
        raise RuntimeError(f"Default remote is not gdrive:// ({url})")
    rest = url[len("gdrive://"):].strip("/")
    parts = [p for p in rest.split("/") if p]
    root_id = parts[0]
    subpath_parts = parts[1:]
    git_subpath = "/".join(subpath_parts + ["_git"])
    rcfg["url"] = f"gdrive://{root_id}"
    dvc_fs = DvcGDriveFS(**rcfg)
    git_dir_id = dvc_fs.fs._get_item_id(f"{root_id}/{git_subpath}", create=False)
    client = dvc_fs.fs.client
    existing = client.ListFile({
        "q": f"'{git_dir_id}' in parents and title = 'repo.bundle' and trashed = false"
    }).GetList()
    if not existing:
        raise FileNotFoundError("Google Drive 上尚未找到 _git/repo.bundle，请先执行一次推送。")
    item = client.CreateFile({"id": existing[0]["id"]})
    item.GetContentFile(dest_path)
    print(json.dumps({"fileId": existing[0]["id"], "remotePath": f"{url.rstrip('/')}/_git/repo.bundle"}, ensure_ascii=False))
`.trim();

export interface GitBundlePushResult extends CommandResult {
  sizeBytes?: number;
  sizeFormatted?: string;
  bundleFileId?: string;
  remotePath?: string;
}

export async function pushGitBundleToGDrive(
  cwd: string,
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<GitBundlePushResult> {
  const allShas = await getAllCommitShas(cwd);
  if (allShas.length === 0) {
    return { code: 0, stdout: '尚无本地提交，跳过 Git bundle 打包。', stderr: '', sizeBytes: 0, sizeFormatted: '0 B' };
  }

  const bundlePath = path.join(cwd, '.git', 'drivetree-sync.bundle');
  try {
    onOutput?.('正在将本地 Git 历史与代码打包为单文件 repo.bundle...\n');
    const bundleRes = await createGitBundle(cwd, bundlePath);
    if (bundleRes.code !== 0) return bundleRes;

    const sizeBytes = fs.existsSync(bundlePath) ? fs.statSync(bundlePath).size : 0;
    const sizeFormatted = formatBytes(sizeBytes);
    onOutput?.(`Git 仓库包生成完成 (${sizeFormatted})，正在上传至 Google Drive (_git/repo.bundle)...\n`);

    const pyExe = await resolvePythonForDvc(customDvcPath);
    const upRes = await runCommand(pyExe, ['-u', '-c', GDRIVE_BUNDLE_UPLOAD_PY, cwd, bundlePath], {
      cwd,
      onOutput,
    });
    if (upRes.code !== 0) {
      return { ...upRes, sizeBytes, sizeFormatted };
    }

    let bundleFileId: string | undefined;
    let remotePath: string | undefined;
    const lastJsonLine = upRes.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .reverse()
      .find((l) => l.startsWith('{'));
    if (lastJsonLine) {
      try {
        const parsed = JSON.parse(lastJsonLine) as { fileId?: string; remotePath?: string };
        bundleFileId = parsed.fileId;
        remotePath = parsed.remotePath;
      } catch {
        // ignore
      }
    }

    writeDriveSyncState(cwd, {
      remoteUrl: remotePath,
      bundleFileId,
      bundleSizeBytes: sizeBytes,
      syncedAt: new Date().toISOString(),
      syncedShas: allShas,
    });

    return {
      code: 0,
      stdout: `Git 仓库包 (${sizeFormatted}) 已同步至 Google Drive: ${remotePath || '_git/repo.bundle'}`,
      stderr: '',
      sizeBytes,
      sizeFormatted,
      bundleFileId,
      remotePath,
    };
  } finally {
    if (fs.existsSync(bundlePath)) {
      fs.rmSync(bundlePath, { force: true });
    }
  }
}

export async function pullGitBundleFromGDrive(
  cwd: string,
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<CommandResult> {
  const bundlePath = path.join(cwd, '.git', 'drivetree-remote.bundle');
  try {
    onOutput?.('正在从 Google Drive 下载 Git 仓库包 (_git/repo.bundle)...\n');
    const pyExe = await resolvePythonForDvc(customDvcPath);
    const dlRes = await runCommand(pyExe, ['-u', '-c', GDRIVE_BUNDLE_DOWNLOAD_PY, cwd, bundlePath], {
      cwd,
      onOutput,
    });
    if (dlRes.code !== 0) return dlRes;

    onOutput?.('正在合并 Google Drive 上的 Git 提交记录...\n');
    const mergeRes = await fetchAndMergeBundle(cwd, bundlePath);
    if (mergeRes.code !== 0) return mergeRes;

    const allShas = await getAllCommitShas(cwd);
    const sizeBytes = fs.existsSync(bundlePath) ? fs.statSync(bundlePath).size : 0;
    writeDriveSyncState(cwd, {
      bundleSizeBytes: sizeBytes,
      syncedAt: new Date().toISOString(),
      syncedShas: allShas,
    });
    return { code: 0, stdout: '已从 Google Drive 同步 Git 历史与代码指针。', stderr: '' };
  } finally {
    if (fs.existsSync(bundlePath)) {
      fs.rmSync(bundlePath, { force: true });
    }
  }
}

export async function dvcPull(
  cwd: string,
  targets?: string[],
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<CommandResult> {
  const args = ['pull', ...(targets && targets.length > 0 ? targets : [])];
  return dvc(cwd, args, onOutput, customDvcPath);
}

export async function dvcCheckout(
  cwd: string,
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<CommandResult> {
  return dvc(cwd, ['checkout'], onOutput, customDvcPath);
}

export async function dvcGcWorkspace(
  cwd: string,
  onOutput?: (chunk: string) => void,
  customDvcPath?: string
): Promise<CommandResult> {
  return dvc(cwd, ['gc', '-w', '-f'], onOutput, customDvcPath);
}

function findDvcFiles(rootDir: string): string[] {
  const found: string[] = [];
  const skip = new Set(['.git', '.dvc', 'node_modules', 'dist', 'dist-electron']);

  function walk(dir: string) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.dvc')) {
        found.push(path.relative(rootDir, full).replace(/\\/g, '/'));
      }
    }
  }

  walk(rootDir);
  return found;
}

export function isMd5InLocalCache(cwd: string, md5: string): boolean {
  if (!md5 || md5.length < 4) return false;
  const cleanMd5 = md5.replace(/\.dir$/, '');
  const prefix = cleanMd5.slice(0, 2);
  const rest = cleanMd5.slice(2);
  const dvc3Path = path.join(cwd, '.dvc', 'cache', 'files', 'md5', prefix, rest);
  const dvc2Path = path.join(cwd, '.dvc', 'cache', prefix, rest);
  return fs.existsSync(dvc3Path) || fs.existsSync(dvc2Path);
}

export async function listDvcAssets(
  cwd: string,
  checkCloudStatus = false,
  customDvcPath?: string
): Promise<DvcAssetItem[]> {
  if (!fs.existsSync(path.join(cwd, '.dvc'))) return [];

  const dvcFiles = findDvcFiles(cwd);
  let cloudPendingSet = new Set<string>();
  let cloudMissingSet = new Set<string>();
  let cloudCheckSucceeded = false;

  if (checkCloudStatus) {
    try {
      const stRes = await dvc(cwd, ['status', '-c', '--json'], undefined, customDvcPath);
      if (stRes.code === 0 && stRes.stdout.trim()) {
        cloudCheckSucceeded = true;
        const parsed = JSON.parse(stRes.stdout) as Record<string, unknown>;
        for (const [k, v] of Object.entries(parsed)) {
          if (k === 'not_in_remote' && Array.isArray(v)) {
            for (const item of v) {
              if (typeof item === 'string') cloudPendingSet.add(item.replace(/\\/g, '/'));
              else if (item && typeof item === 'object' && 'path' in item) {
                cloudPendingSet.add(String((item as { path: string }).path).replace(/\\/g, '/'));
              }
            }
          }
          if (k === 'not_in_cache' && Array.isArray(v)) {
            for (const item of v) {
              if (typeof item === 'string') cloudMissingSet.add(item.replace(/\\/g, '/'));
            }
          }
        }
      }
    } catch {
      cloudCheckSucceeded = false;
    }
  }

  const assets: DvcAssetItem[] = [];
  for (const dvcRelPath of dvcFiles) {
    try {
      const content = fs.readFileSync(path.join(cwd, dvcRelPath), 'utf-8');
      const meta = parseDvcYaml(content);
      if (!meta) continue;

      const dvcDirRel = path.posix.dirname(dvcRelPath);
      const assetRel = dvcDirRel === '.' ? meta.outPath : path.posix.join(dvcDirRel, meta.outPath);
      const inWorkingTree = fs.existsSync(path.join(cwd, assetRel));
      const inLocalCache = isMd5InLocalCache(cwd, meta.md5);

      let cloudStatus: DvcAssetItem['cloudStatus'] = 'unknown';
      if (!inWorkingTree && !inLocalCache) {
        cloudStatus = 'cloudOnly';
      } else if (cloudCheckSucceeded) {
        if (cloudPendingSet.has(dvcRelPath) || cloudPendingSet.has(assetRel)) {
          cloudStatus = 'pendingPush';
        } else {
          cloudStatus = 'synced';
        }
      }

      assets.push({
        dvcFilePath: dvcRelPath,
        assetPath: assetRel,
        md5: meta.md5,
        sizeBytes: meta.sizeBytes,
        sizeFormatted: meta.sizeFormatted,
        nfiles: meta.nfiles,
        inWorkingTree,
        inLocalCache,
        cloudStatus,
      });
    } catch {
      // skip invalid dvc yaml
    }
  }

  return assets;
}

export async function freeLocalAssetSpace(
  cwd: string,
  dvcFilePath: string
): Promise<{ ok: boolean; message: string }> {
  const fullDvcPath = path.join(cwd, dvcFilePath);
  if (!fs.existsSync(fullDvcPath)) {
    return { ok: false, message: `未找到指针文件 ${dvcFilePath}` };
  }
  const meta = parseDvcYaml(fs.readFileSync(fullDvcPath, 'utf-8'));
  if (!meta || !meta.md5) {
    return { ok: false, message: '无法解析 .dvc 指针元数据' };
  }

  const dvcDirRel = path.posix.dirname(dvcFilePath.replace(/\\/g, '/'));
  const assetRel = dvcDirRel === '.' ? meta.outPath : path.posix.join(dvcDirRel, meta.outPath);
  const fullAssetPath = path.join(cwd, assetRel);

  if (fs.existsSync(fullAssetPath)) {
    fs.rmSync(fullAssetPath, { recursive: true, force: true });
  }

  const cleanMd5 = meta.md5.replace(/\.dir$/, '');
  const prefix = cleanMd5.slice(0, 2);
  const rest = cleanMd5.slice(2);
  for (const cacheCandidate of [
    path.join(cwd, '.dvc', 'cache', 'files', 'md5', prefix, rest),
    path.join(cwd, '.dvc', 'cache', prefix, rest),
  ]) {
    if (fs.existsSync(cacheCandidate)) {
      fs.rmSync(cacheCandidate, { recursive: true, force: true });
    }
  }

  return {
    ok: true,
    message: `已释放 ${assetRel} 的本地空间（${meta.sizeFormatted}），.dvc 指针已保留，随时可通过「从 Drive 下载」恢复。`,
  };
}

export async function getDvcMetaAtCommit(
  cwd: string,
  sha: string,
  dvcFilePath: string
): Promise<(DvcFileMeta & { inLocalCache: boolean }) | null> {
  const raw = await getFileAtCommit(cwd, sha, dvcFilePath);
  if (!raw) return null;
  const meta = parseDvcYaml(raw);
  if (!meta) return null;
  return {
    ...meta,
    inLocalCache: isMd5InLocalCache(cwd, meta.md5),
  };
}

interface ResolvedCloneAuth {
  rootId: string;
  subpath: string;
  authMode: 'custom_oauth' | 'default_oauth' | 'service_account';
  clientId?: string;
  clientSecret?: string;
  serviceAccountPath?: string;
  pythonRemoteConfig: Record<string, string | boolean>;
}

function readRepoGDriveCredentials(repoPath: string): {
  remoteName: string;
  folderId: string;
  subpath: string;
  authMode: 'custom_oauth' | 'default_oauth' | 'service_account';
  clientId?: string;
  clientSecret?: string;
  serviceAccountPath?: string;
} | null {
  const dvcDir = path.join(repoPath, '.dvc');
  if (!fs.existsSync(dvcDir)) return null;
  const merged = mergeIni(path.join(dvcDir, 'config'), path.join(dvcDir, 'config.local'));
  const defaultName = merged['core']?.['remote'];

  const candidates: Array<{ name: string; kv: Record<string, string> }> = [];
  for (const [sec, kv] of Object.entries(merged)) {
    const remMatch = sec.match(/^['"]?remote\s+["']([^"']+)["']['"]?$/);
    if (!remMatch) continue;
    const url = kv['url'] ?? '';
    if (url.startsWith('gdrive://')) {
      candidates.push({ name: remMatch[1], kv });
    }
  }
  if (candidates.length === 0) return null;

  const chosen = candidates.find((c) => c.name === defaultName) || candidates[0];
  const parsed = parseGDriveRemoteUrl(chosen.kv['url'] || '');
  const useSa = chosen.kv['gdrive_use_service_account']?.toLowerCase() === 'true';
  const clientId = chosen.kv['gdrive_client_id']?.trim() || undefined;
  const clientSecret = chosen.kv['gdrive_client_secret']?.trim() || undefined;
  const serviceAccountPath = chosen.kv['gdrive_service_account_json_file_path']?.trim() || undefined;

  let authMode: 'custom_oauth' | 'default_oauth' | 'service_account' = 'default_oauth';
  if (useSa) authMode = 'service_account';
  else if (clientId && clientSecret) authMode = 'custom_oauth';

  return {
    remoteName: chosen.name,
    folderId: parsed.folderId,
    subpath: parsed.subpath,
    authMode,
    clientId,
    clientSecret,
    serviceAccountPath,
  };
}

export function readRepoGDrivePreset(repoPath: string): GDriveDefaultPreset | null {
  const creds = readRepoGDriveCredentials(repoPath);
  if (!creds || !creds.folderId) return null;
  return {
    remoteName: creds.remoteName || 'mygdrive',
    folderInput: creds.folderId,
    useAutoSubfolder: Boolean(creds.subpath),
    authMode: creds.authMode,
    clientId: creds.clientId,
    clientSecret: creds.clientSecret,
    serviceAccountPath: creds.serviceAccountPath,
  };
}

function resolveCloneAuthConfig(options: GDriveCloneAuthOptions): ResolvedCloneAuth {
  const reused = options.reuseFromRepoPath?.trim()
    ? readRepoGDriveCredentials(options.reuseFromRepoPath.trim())
    : null;

  const rootId = extractGDriveFolderId(options.folderInput || '') || reused?.folderId || '';
  const subpath = normalizeGDriveSubpath(options.subpath || '');

  const authMode = reused ? reused.authMode : options.authMode;
  const clientId = (reused ? reused.clientId : options.clientId)?.trim() || undefined;
  const clientSecret = (reused ? reused.clientSecret : options.clientSecret)?.trim() || undefined;
  const serviceAccountPath = (reused ? reused.serviceAccountPath : options.serviceAccountPath)?.trim() || undefined;

  const pythonRemoteConfig: Record<string, string | boolean> = {
    url: rootId ? `gdrive://${rootId}` : '',
    gdrive_acknowledge_abuse: true,
  };

  if (authMode === 'service_account') {
    pythonRemoteConfig.gdrive_use_service_account = true;
    if (serviceAccountPath) {
      pythonRemoteConfig.gdrive_service_account_json_file_path = serviceAccountPath;
    }
  } else if (authMode === 'custom_oauth') {
    if (clientId) pythonRemoteConfig.gdrive_client_id = clientId;
    if (clientSecret) pythonRemoteConfig.gdrive_client_secret = clientSecret;
  }

  return {
    rootId,
    subpath,
    authMode,
    clientId,
    clientSecret,
    serviceAccountPath,
    pythonRemoteConfig,
  };
}

export async function applyGDriveLocalCredentials(
  cwd: string,
  targetRemoteUrl: string,
  auth: {
    authMode: 'custom_oauth' | 'default_oauth' | 'service_account';
    clientId?: string;
    clientSecret?: string;
    serviceAccountPath?: string;
  },
  customDvcPath?: string
): Promise<CommandResult> {
  const parsedTarget = parseGDriveRemoteUrl(targetRemoteUrl);
  const dvcDir = path.join(cwd, '.dvc');
  if (!fs.existsSync(dvcDir)) {
    return configureGDriveRemote(
      cwd,
      {
        remoteName: 'mygdrive',
        folderInput: parsedTarget.folderId,
        subpath: parsedTarget.subpath,
        authMode: auth.authMode,
        clientId: auth.clientId,
        clientSecret: auth.clientSecret,
        serviceAccountPath: auth.serviceAccountPath,
      },
      undefined,
      customDvcPath
    );
  }

  const baseConfigPath = path.join(dvcDir, 'config');
  const parsedBase = fs.existsSync(baseConfigPath)
    ? parseIniSections(fs.readFileSync(baseConfigPath, 'utf-8'))
    : {};
  let remoteName = parsedBase['core']?.['remote'] || '';
  let baseRemoteUrl = '';

  const baseRemotes: Array<{ name: string; url: string }> = [];
  for (const [sec, kv] of Object.entries(parsedBase)) {
    const m = sec.match(/^['"]?remote\s+["']([^"']+)["']['"]?$/);
    if (m) {
      baseRemotes.push({ name: m[1], url: kv['url'] || '' });
    }
  }

  if (!remoteName && baseRemotes.length > 0) {
    const gdriveOne = baseRemotes.find((r) => r.url.startsWith('gdrive://')) || baseRemotes[0];
    remoteName = gdriveOne.name;
  }
  if (!remoteName) {
    remoteName = 'mygdrive';
  }
  baseRemoteUrl = baseRemotes.find((r) => r.name === remoteName)?.url || '';

  if (baseRemotes.length === 0) {
    const addRes = await dvc(cwd, ['remote', 'add', '--local', '-d', '-f', remoteName, targetRemoteUrl], undefined, customDvcPath);
    if (addRes.code !== 0) return addRes;
  } else if (baseRemoteUrl.replace(/\/+$/, '') !== targetRemoteUrl.replace(/\/+$/, '')) {
    const urlRes = await dvc(cwd, ['remote', 'modify', '--local', remoteName, 'url', targetRemoteUrl], undefined, customDvcPath);
    if (urlRes.code !== 0) return urlRes;
  }

  await dvc(cwd, ['remote', 'modify', '--local', remoteName, 'gdrive_acknowledge_abuse', 'true'], undefined, customDvcPath);

  if (auth.authMode === 'service_account') {
    const res = await dvc(
      cwd,
      ['remote', 'modify', '--local', remoteName, 'gdrive_use_service_account', 'true'],
      undefined,
      customDvcPath
    );
    if (res.code !== 0) return res;
    if (auth.serviceAccountPath?.trim()) {
      const saRes = await dvc(
        cwd,
        ['remote', 'modify', '--local', remoteName, 'gdrive_service_account_json_file_path', auth.serviceAccountPath.trim()],
        undefined,
        customDvcPath
      );
      if (saRes.code !== 0) return saRes;
    }
  } else {
    await dvc(cwd, ['remote', 'modify', '--local', remoteName, '-u', 'gdrive_use_service_account'], undefined, customDvcPath);
    if (auth.authMode === 'custom_oauth') {
      if (auth.clientId?.trim()) {
        const idRes = await dvc(
          cwd,
          ['remote', 'modify', '--local', remoteName, 'gdrive_client_id', auth.clientId.trim()],
          undefined,
          customDvcPath
        );
        if (idRes.code !== 0) return idRes;
      }
      if (auth.clientSecret?.trim()) {
        const secRes = await dvc(
          cwd,
          ['remote', 'modify', '--local', remoteName, 'gdrive_client_secret', auth.clientSecret.trim()],
          undefined,
          customDvcPath
        );
        if (secRes.code !== 0) return secRes;
      }
    } else {
      await dvc(cwd, ['remote', 'modify', '--local', remoteName, '-u', 'gdrive_client_id'], undefined, customDvcPath);
      await dvc(cwd, ['remote', 'modify', '--local', remoteName, '-u', 'gdrive_client_secret'], undefined, customDvcPath);
    }
  }

  return { code: 0, stdout: `已写入本地 Google Drive 凭据 (${remoteName})`, stderr: '' };
}

const GDRIVE_LIST_REPOS_PY = `
import json
import os
from dvc_gdrive import GDriveFileSystem as DvcGDriveFS

cfg = json.loads(os.environ["DRIVETREE_GDRIVE_CFG"])
root_id = cfg["root_id"]
rcfg = cfg["remote_config"]

dvc_fs = DvcGDriveFS(**rcfg)
client = dvc_fs.fs.client
repos = []

def find_bundle(folder_id):
    git_dirs = client.ListFile({
        "q": f"'{folder_id}' in parents and title = '_git' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
    }).GetList()
    if not git_dirs:
        return None
    git_id = git_dirs[0]["id"]
    bundles = client.ListFile({
        "q": f"'{git_id}' in parents and title = 'repo.bundle' and trashed = false"
    }).GetList()
    if not bundles:
        return None
    return bundles[0]

root_bundle = find_bundle(root_id)
if root_bundle:
    repos.append({
        "name": "(根目录直存仓库)",
        "subpath": "",
        "folderId": root_id,
        "bundleFileId": root_bundle["id"],
        "bundleSizeBytes": int(root_bundle.get("fileSize") or 0),
        "modifiedTime": root_bundle.get("modifiedDate") or ""
    })

subfolders = client.ListFile({
    "q": f"'{root_id}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
}).GetList()

for folder in sorted(subfolders, key=lambda x: (x.get("title") or "").lower()):
    title = folder.get("title") or ""
    if not title or title in ("_git", "files"):
        continue
    bundle = find_bundle(folder["id"])
    if bundle:
        repos.append({
            "name": title,
            "subpath": title,
            "folderId": folder["id"],
            "bundleFileId": bundle["id"],
            "bundleSizeBytes": int(bundle.get("fileSize") or 0),
            "modifiedTime": bundle.get("modifiedDate") or ""
        })

print(json.dumps({"repos": repos}, ensure_ascii=False))
`.trim();

const GDRIVE_CLONE_DOWNLOAD_PY = `
import json
import os
import sys
from dvc_gdrive import GDriveFileSystem as DvcGDriveFS

dest_path = sys.argv[1]
cfg = json.loads(os.environ["DRIVETREE_GDRIVE_CFG"])
root_id = cfg["root_id"]
subpath = cfg.get("subpath", "").strip("/")
rcfg = cfg["remote_config"]

dvc_fs = DvcGDriveFS(**rcfg)
client = dvc_fs.fs.client

curr_id = root_id
if subpath:
    for seg in [p for p in subpath.split("/") if p]:
        matches = client.ListFile({
            "q": f"'{curr_id}' in parents and title = '{seg}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
        }).GetList()
        if not matches:
            raise FileNotFoundError(f"在 Google Drive 目标路径中未找到子目录 '{seg}'。")
        curr_id = matches[0]["id"]

git_dirs = client.ListFile({
    "q": f"'{curr_id}' in parents and title = '_git' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
}).GetList()
if not git_dirs:
    raise FileNotFoundError("未找到 _git 目录：该 Google Drive 文件夹尚未通过 DriveTree 纯云端模式推送 Git 历史。")
git_dir_id = git_dirs[0]["id"]

bundles = client.ListFile({
    "q": f"'{git_dir_id}' in parents and title = 'repo.bundle' and trashed = false"
}).GetList()
if not bundles:
    raise FileNotFoundError("未找到 _git/repo.bundle 文件：请先在源仓库执行一次「推送」以生成 Git 仓库包。")

bundle_meta = bundles[0]
item = client.CreateFile({"id": bundle_meta["id"]})
item.GetContentFile(dest_path)

remote_url = f"gdrive://{root_id}/{subpath}" if subpath else f"gdrive://{root_id}"
print(json.dumps({
    "fileId": bundle_meta["id"],
    "remotePath": f"{remote_url}/_git/repo.bundle",
    "sizeBytes": int(bundle_meta.get("fileSize") or os.path.getsize(dest_path)),
    "modifiedTime": bundle_meta.get("modifiedDate") or ""
}, ensure_ascii=False))
`.trim();

export async function listGDriveRepos(
  options: GDriveCloneAuthOptions,
  customDvcPath?: string
): Promise<{ ok: boolean; repos: GDriveRemoteRepoEntry[]; error?: string }> {
  const resolved = resolveCloneAuthConfig(options);
  if (!resolved.rootId) {
    return { ok: false, repos: [], error: '请输入有效的 Google Drive Folder ID 或链接。' };
  }
  if (resolved.authMode === 'custom_oauth' && (!resolved.clientId || !resolved.clientSecret)) {
    return {
      ok: false,
      repos: [],
      error: '使用自有 OAuth2 模式扫描云端时，请填写完整的 Client ID 和 Client Secret。',
    };
  }
  if (resolved.authMode === 'service_account' && !resolved.serviceAccountPath) {
    return {
      ok: false,
      repos: [],
      error: '使用 Service Account 模式时，请选择有效的 JSON 密钥文件路径。',
    };
  }

  const pyExe = await resolvePythonForDvc(customDvcPath);
  const res = await runCommand(pyExe, ['-u', '-c', GDRIVE_LIST_REPOS_PY], {
    env: {
      DRIVETREE_GDRIVE_CFG: JSON.stringify({
        root_id: resolved.rootId,
        remote_config: resolved.pythonRemoteConfig,
      }),
    },
    timeoutMs: 60000,
  });

  if (res.code !== 0) {
    return {
      ok: false,
      repos: [],
      error: res.stderr.trim() || res.stdout.trim() || '扫描 Google Drive 仓库失败。',
    };
  }

  const jsonLine = res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .reverse()
    .find((l) => l.startsWith('{'));
  if (!jsonLine) {
    return { ok: true, repos: [] };
  }

  try {
    const parsed = JSON.parse(jsonLine) as {
      repos?: Array<{
        name: string;
        subpath: string;
        folderId: string;
        bundleFileId: string;
        bundleSizeBytes: number;
        modifiedTime?: string;
      }>;
    };
    const repos: GDriveRemoteRepoEntry[] = (parsed.repos || []).map((r) => ({
      name: r.name,
      subpath: r.subpath,
      folderId: r.folderId,
      bundleFileId: r.bundleFileId,
      bundleSizeBytes: Number(r.bundleSizeBytes || 0),
      bundleSizeFormatted: formatBytes(Number(r.bundleSizeBytes || 0)),
      modifiedTime: r.modifiedTime,
    }));
    return { ok: true, repos };
  } catch (err) {
    return {
      ok: false,
      repos: [],
      error: `解析云端仓库列表失败: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function cloneFromGDrive(
  options: GDriveCloneOptions,
  callbacks?: {
    onStage?: (label: string, percent: number) => void;
    onOutput?: (chunk: string) => void;
  },
  customDvcPath?: string
): Promise<CommandResult> {
  const targetDir = options.targetDir.trim();
  if (!targetDir) {
    return { code: 1, stdout: '', stderr: '请选择或输入本地保存路径。' };
  }

  if (fs.existsSync(targetDir)) {
    const stat = fs.statSync(targetDir);
    if (!stat.isDirectory()) {
      return { code: 1, stdout: '', stderr: '目标路径已存在且不是文件夹，请更换保存路径。' };
    }
    if (fs.readdirSync(targetDir).length > 0) {
      return {
        code: 1,
        stdout: '',
        stderr: '目标目录已存在且不为空，请选择空目录或输入新的子文件夹路径。',
      };
    }
  }

  const resolved = resolveCloneAuthConfig(options);
  if (!resolved.rootId) {
    return { code: 1, stdout: '', stderr: '请输入有效的 Google Drive Folder ID 或链接。' };
  }
  if (resolved.authMode === 'custom_oauth' && (!resolved.clientId || !resolved.clientSecret)) {
    return {
      code: 1,
      stdout: '',
      stderr: '使用自有 OAuth2 模式克隆时，请填写完整的 Client ID 和 Client Secret。',
    };
  }
  if (resolved.authMode === 'service_account' && !resolved.serviceAccountPath) {
    return {
      code: 1,
      stdout: '',
      stderr: '使用 Service Account 模式时，请选择有效的 JSON 密钥文件路径。',
    };
  }

  const tmpBundlePath = path.join(os.tmpdir(), `drivetree-clone-${Date.now()}.bundle`);
  try {
    callbacks?.onStage?.('正在从 Google Drive 下载 Git 仓库包 (_git/repo.bundle)...', 15);
    callbacks?.onOutput?.('正在连接 Google Drive 下载 _git/repo.bundle...\n');

    const pyExe = await resolvePythonForDvc(customDvcPath);
    const dlRes = await runCommand(pyExe, ['-u', '-c', GDRIVE_CLONE_DOWNLOAD_PY, tmpBundlePath], {
      onOutput: callbacks?.onOutput,
      env: {
        DRIVETREE_GDRIVE_CFG: JSON.stringify({
          root_id: resolved.rootId,
          subpath: resolved.subpath,
          remote_config: resolved.pythonRemoteConfig,
        }),
      },
    });
    if (dlRes.code !== 0) {
      return dlRes;
    }

    let bundleInfo: { fileId?: string; remotePath?: string; sizeBytes?: number } = {};
    const lastJsonLine = dlRes.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .reverse()
      .find((l) => l.startsWith('{'));
    if (lastJsonLine) {
      try {
        bundleInfo = JSON.parse(lastJsonLine) as typeof bundleInfo;
      } catch {
        // ignore
      }
    }

    callbacks?.onStage?.('正在还原 Git 历史、代码与分支...', 45);
    const cloneRes = await cloneRepoFromBundle(tmpBundlePath, targetDir, callbacks?.onOutput);
    if (cloneRes.code !== 0) {
      return cloneRes;
    }

    const allShas = await getAllCommitShas(targetDir);
    const targetRemoteUrl = buildGDriveRemoteUrl(resolved.rootId, resolved.subpath);
    writeDriveSyncState(targetDir, {
      remoteUrl: bundleInfo.remotePath || `${targetRemoteUrl}/_git/repo.bundle`,
      bundleFileId: bundleInfo.fileId,
      bundleSizeBytes: bundleInfo.sizeBytes,
      syncedAt: new Date().toISOString(),
      syncedShas: allShas,
    });

    callbacks?.onStage?.('正在绑定 Google Drive 凭据并安装 DVC 钩子...', 65);
    const credRes = await applyGDriveLocalCredentials(
      targetDir,
      targetRemoteUrl,
      {
        authMode: resolved.authMode,
        clientId: resolved.clientId,
        clientSecret: resolved.clientSecret,
        serviceAccountPath: resolved.serviceAccountPath,
      },
      customDvcPath
    );
    if (credRes.code !== 0) {
      return credRes;
    }

    await installDvcHooks(targetDir, undefined, customDvcPath).catch(() => undefined);

    if (options.pullDvc && fs.existsSync(path.join(targetDir, '.dvc'))) {
      callbacks?.onStage?.('正在从 Google Drive 拉取 DVC 大文件...', 80);
      const pullRes = await dvcPull(targetDir, undefined, callbacks?.onOutput, customDvcPath);
      if (pullRes.code !== 0) {
        return {
          code: pullRes.code,
          stdout: pullRes.stdout,
          stderr: pullRes.stderr || 'Git 仓库已从 Google Drive 克隆成功，但 DVC 大文件拉取失败（可在右侧栏稍后点「拉取」重试）。',
        };
      }
    }

    return {
      code: 0,
      stdout: '已成功从 Google Drive 克隆 Git 仓库并同步 DVC 资产。',
      stderr: '',
    };
  } finally {
    if (fs.existsSync(tmpBundlePath)) {
      fs.rmSync(tmpBundlePath, { force: true });
    }
  }
}
