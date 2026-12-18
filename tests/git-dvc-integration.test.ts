import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as appUpdateService from '../electron/services/appUpdateService';
import * as dvcService from '../electron/services/dvcService';
import * as gitService from '../electron/services/gitService';
import { resolveDvcCommand, runCommand } from '../electron/services/runner';

test('Git + DVC end-to-end track, commit, push, free local space, and pull restore', async () => {
  const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drivetree-e2e-'));
  const repoDir = path.join(baseTmp, 'repo');
  const remoteDir = path.join(baseTmp, 'dvc-remote');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(remoteDir, { recursive: true });

  try {
    // 1. Init Git & configure local author for isolated temp repo
    const initGit = await gitService.initRepo(repoDir);
    assert.equal(initGit.code, 0, initGit.stderr);
    await runCommand('git', ['config', 'user.name', 'DriveTree Test'], { cwd: repoDir });
    await runCommand('git', ['config', 'user.email', 'test@drivetree.local'], { cwd: repoDir });

    // 2. Init DVC & hooks
    const initDvc = await dvcService.initDvc(repoDir);
    assert.equal(initDvc.code, 0, initDvc.stderr);
    assert.ok(fs.existsSync(path.join(repoDir, '.dvc')));
    assert.ok(fs.existsSync(path.join(repoDir, '.git', 'hooks', 'post-checkout')));

    // 3. Configure local DVC remote (simulating cloud storage without OAuth)
    const dvcExec = await resolveDvcCommand();
    const remRes = await runCommand(
      dvcExec.exe,
      [...dvcExec.baseArgs, 'remote', 'add', '-d', 'localtest', remoteDir],
      { cwd: repoDir }
    );
    assert.equal(remRes.code, 0, remRes.stderr);

    // 4. Create test binary payload and track with DVC
    const payload = crypto.randomBytes(64 * 1024);
    const expectedHash = crypto.createHash('sha256').update(payload).digest('hex');
    const assetRel = 'weights.bin';
    fs.writeFileSync(path.join(repoDir, assetRel), payload);

    const statusBefore = await gitService.getWorkingStatus(repoDir, 0.01); // 10 KB threshold
    const largeEntry = statusBefore.unstaged.find((f) => f.path === assetRel);
    assert.ok(largeEntry);
    assert.equal(largeEntry.isLarge, true);

    const trackRes = await dvcService.trackWithDvc(repoDir, assetRel);
    assert.equal(trackRes.code, 0, trackRes.stderr);
    assert.ok(fs.existsSync(path.join(repoDir, 'weights.bin.dvc')));

    // Stage .dvc directory config as well and commit
    await gitService.stageFiles(repoDir, ['.dvc', '.gitignore', 'weights.bin.dvc']);
    const commitRes = await gitService.commitChanges(repoDir, 'feat: add weights.bin via DVC');
    assert.equal(commitRes.code, 0, commitRes.stderr);

    // 5. Verify commit log detects DVC commit & metadata
    const commits = await gitService.getCommitLog(repoDir);
    assert.equal(commits.length, 1);
    assert.equal(commits[0].hasDvc, true);
    assert.ok(commits[0].dvcFiles.includes('weights.bin.dvc'));

    const meta = await dvcService.getDvcMetaAtCommit(repoDir, commits[0].sha, 'weights.bin.dvc');
    assert.ok(meta);
    assert.equal(meta.sizeBytes, 64 * 1024);

    // 6. Push to remote, free local space, verify cloudOnly, then pull and verify bit-for-bit match
    const pushRes = await dvcService.dvcPush(repoDir);
    assert.equal(pushRes.code, 0, pushRes.stderr);

    const freeRes = await dvcService.freeLocalAssetSpace(repoDir, 'weights.bin.dvc');
    assert.equal(freeRes.ok, true);
    assert.equal(fs.existsSync(path.join(repoDir, assetRel)), false);

    const assetsAfterFree = await dvcService.listDvcAssets(repoDir, false);
    assert.equal(assetsAfterFree.length, 1);
    assert.equal(assetsAfterFree[0].inWorkingTree, false);
    assert.equal(assetsAfterFree[0].inLocalCache, false);

    const pullRes = await dvcService.dvcPull(repoDir, ['weights.bin.dvc']);
    assert.equal(pullRes.code, 0, pullRes.stderr);
    assert.equal(fs.existsSync(path.join(repoDir, assetRel)), true);

    const restoredHash = crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(repoDir, assetRel)))
      .digest('hex');
    assert.equal(restoredHash, expectedHash);
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});

test('configureGDriveRemote writes .dvc/config and .dvc/config.local and getDvcInfo parses it', async () => {
  const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drivetree-gdrive-cfg-'));
  const repoDir = path.join(baseTmp, 'repo');
  fs.mkdirSync(repoDir, { recursive: true });

  try {
    const initGit = await gitService.initRepo(repoDir);
    assert.equal(initGit.code, 0, initGit.stderr);

    const cfgRes = await dvcService.configureGDriveRemote(repoDir, {
      remoteName: 'mygdrive',
      folderInput: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
      subpath: 'SampleProject',
      authMode: 'custom_oauth',
      clientId: 'test-client.apps.googleusercontent.com',
      clientSecret: 'test-oauth-secret-placeholder',
    });
    assert.equal(cfgRes.code, 0, cfgRes.stderr);

    const cfgText = fs.readFileSync(path.join(repoDir, '.dvc', 'config'), 'utf-8');
    const localText = fs.readFileSync(path.join(repoDir, '.dvc', 'config.local'), 'utf-8');
    assert.ok(cfgText.includes('gdrive://1AbCdEfGhIjKlMnOpQrStUvWxYz012345/SampleProject'));
    assert.ok(localText.includes('test-client.apps.googleusercontent.com'));

    const info = await dvcService.getDvcInfo(repoDir);
    assert.equal(info.isDvcInitialized, true);
    assert.equal(info.remotes.length, 1);
    assert.equal(info.remotes[0].isGDrive, true);
    assert.equal(info.remotes[0].folderId, '1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
    assert.equal(info.remotes[0].subpath, 'SampleProject');
    assert.equal(info.remotes[0].authMode, 'custom_oauth');
    assert.equal(info.remotes[0].hasClientId, true);
    assert.equal(info.remotes[0].hasClientSecret, true);

    const preset = dvcService.readRepoGDrivePreset(repoDir);
    assert.deepEqual(preset, {
      remoteName: 'mygdrive',
      folderInput: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
      useAutoSubfolder: true,
      authMode: 'custom_oauth',
      clientId: 'test-client.apps.googleusercontent.com',
      clientSecret: 'test-oauth-secret-placeholder',
      serviceAccountPath: undefined,
    });
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});

test('stageFiles and unstageFiles batch paths cleanly past Windows command-line limits', async () => {
  const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drivetree-batch-'));
  const repoDir = path.join(baseTmp, 'repo');
  fs.mkdirSync(repoDir, { recursive: true });

  try {
    const initGit = await gitService.initRepo(repoDir);
    assert.equal(initGit.code, 0, initGit.stderr);

    const longDir = path.join('nested_assets_dir', 'blender_textures_pack_2026', 'sub_folder_extra_long_name_for_cmd_limit');
    fs.mkdirSync(path.join(repoDir, longDir), { recursive: true });

    const relPaths: string[] = [];
    for (let i = 0; i < 350; i += 1) {
      const rel = path.posix.join(
        'nested_assets_dir/blender_textures_pack_2026/sub_folder_extra_long_name_for_cmd_limit',
        `material_texture_diffuse_map_index_${String(i).padStart(4, '0')}.txt`
      );
      fs.writeFileSync(path.join(repoDir, rel), `content-${i}`);
      relPaths.push(rel);
    }

    const totalCmdChars = relPaths.reduce((sum, p) => sum + p.length + 1, 0);
    assert.ok(totalCmdChars > 40000, `Expected >40k chars, got ${totalCmdChars}`);

    const stageRes = await gitService.stageFiles(repoDir, relPaths);
    assert.equal(stageRes.code, 0, stageRes.stderr);

    const statusStaged = await gitService.getWorkingStatus(repoDir, 50);
    assert.equal(statusStaged.staged.length, 350);

    const unstageRes = await gitService.unstageFiles(repoDir, relPaths);
    assert.equal(unstageRes.code, 0, unstageRes.stderr);

    const statusUnstaged = await gitService.getWorkingStatus(repoDir, 50);
    assert.equal(statusUnstaged.staged.length, 0);
    assert.equal(statusUnstaged.unstaged.length, 350);
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});

test('getWorkingStatus and stageFiles preserve multi-byte Chinese paths across >70KB pipe chunks', async () => {
  const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drivetree-utf8-chunk-'));
  const repoDir = path.join(baseTmp, 'repo');
  fs.mkdirSync(repoDir, { recursive: true });

  try {
    const initGit = await gitService.initRepo(repoDir);
    assert.equal(initGit.code, 0, initGit.stderr);

    const cnDir = path.join('projects', '01-几何节点复刻', '05-雪林乌鸦动态动画', 'scripts');
    fs.mkdirSync(path.join(repoDir, cnDir), { recursive: true });

    const relPaths: string[] = [];
    for (let i = 0; i < 650; i += 1) {
      const rel = path.posix.join(
        'projects/01-几何节点复刻/05-雪林乌鸦动态动画/scripts',
        `雪林乌鸦动态动画场景构建脚本_编号_${String(i).padStart(4, '0')}.py`
      );
      fs.writeFileSync(path.join(repoDir, rel), `# script ${i}\n`);
      relPaths.push(rel);
    }

    const totalUtf8Bytes = relPaths.reduce((sum, p) => sum + Buffer.byteLength(p, 'utf-8') + 4, 0);
    assert.ok(totalUtf8Bytes > 70000, `Expected >70KB status output, got ${totalUtf8Bytes}`);

    const status = await gitService.getWorkingStatus(repoDir, 50);
    assert.equal(status.unstaged.length, 650);
    for (const item of status.unstaged) {
      assert.equal(item.path.includes('\uFFFD'), false, `Found replacement char in: ${item.path}`);
    }

    const stageRes = await gitService.stageFiles(
      repoDir,
      status.unstaged.map((f) => f.path)
    );
    assert.equal(stageRes.code, 0, stageRes.stderr);

    const afterStage = await gitService.getWorkingStatus(repoDir, 50);
    assert.equal(afterStage.staged.length, 650);
    assert.equal(afterStage.unstaged.length, 0);
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});

test('dvcPushDetailed emits per-file uploading/pushed/skipped events and getCommitLog sets gitSyncState', async () => {
  const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drivetree-push-detail-'));
  const repoDir = path.join(baseTmp, 'repo');
  const remoteDir = path.join(baseTmp, 'remote');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(remoteDir, { recursive: true });

  try {
    await gitService.initRepo(repoDir);
    await runCommand('git', ['config', 'user.name', 'DriveTree Test'], { cwd: repoDir });
    await runCommand('git', ['config', 'user.email', 'test@drivetree.local'], { cwd: repoDir });
    await dvcService.initDvc(repoDir);

    const dvcExec = await resolveDvcCommand();
    const remRes = await runCommand(
      dvcExec.exe,
      [...dvcExec.baseArgs, 'remote', 'add', '-d', 'localtest', remoteDir],
      { cwd: repoDir }
    );
    assert.equal(remRes.code, 0, remRes.stderr);

    fs.writeFileSync(path.join(repoDir, 'asset_a.bin'), crypto.randomBytes(16 * 1024));
    await dvcService.trackWithDvc(repoDir, 'asset_a.bin');
    await gitService.stageFiles(repoDir, ['.dvc', '.gitignore', 'asset_a.bin.dvc']);
    await gitService.commitChanges(repoDir, 'add asset_a');

    const commits = await gitService.getCommitLog(repoDir);
    assert.equal(commits.length, 1);
    assert.equal(commits[0].gitSyncState, 'localOnly');

    const firstEvents: dvcService.DvcPushFileEvent[] = [];
    const push1 = await dvcService.dvcPushDetailed(repoDir, {
      onFileEvent: (ev) => firstEvents.push(ev),
    });
    assert.equal(push1.code, 0, push1.stderr);
    assert.ok(firstEvents.some((e) => e.dvcFilePath === 'asset_a.bin.dvc' && e.status === 'uploading'));
    assert.ok(firstEvents.some((e) => e.dvcFilePath === 'asset_a.bin.dvc' && e.status === 'pushed'));

    const secondEvents: dvcService.DvcPushFileEvent[] = [];
    const push2 = await dvcService.dvcPushDetailed(repoDir, {
      onFileEvent: (ev) => secondEvents.push(ev),
    });
    assert.equal(push2.code, 0, push2.stderr);
    assert.ok(secondEvents.some((e) => e.dvcFilePath === 'asset_a.bin.dvc' && e.status === 'skipped'));
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});

test('createGitBundle + writeDriveSyncState marks commits as Drive 已推送 and fetchAndMergeBundle restores history', async () => {
  const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drivetree-bundle-'));
  const repoA = path.join(baseTmp, 'repoA');
  const repoB = path.join(baseTmp, 'repoB');
  const bundlePath = path.join(baseTmp, 'repo.bundle');
  fs.mkdirSync(repoA, { recursive: true });
  fs.mkdirSync(repoB, { recursive: true });

  try {
    await gitService.initRepo(repoA);
    await runCommand('git', ['config', 'user.name', 'DriveTree Test'], { cwd: repoA });
    await runCommand('git', ['config', 'user.email', 'test@drivetree.local'], { cwd: repoA });
    fs.writeFileSync(path.join(repoA, 'hello.txt'), 'world\n');
    await gitService.stageFiles(repoA, ['hello.txt']);
    await gitService.commitChanges(repoA, 'pure drive commit');

    const bundleRes = await gitService.createGitBundle(repoA, bundlePath);
    assert.equal(bundleRes.code, 0, bundleRes.stderr);
    assert.ok(fs.existsSync(bundlePath));

    const shas = await gitService.getAllCommitShas(repoA);
    assert.equal(shas.length, 1);
    gitService.writeDriveSyncState(repoA, {
      remoteUrl: 'gdrive://dummy/_git/repo.bundle',
      bundleSizeBytes: fs.statSync(bundlePath).size,
      syncedAt: new Date().toISOString(),
      syncedShas: shas,
    });

    const commitsA = await gitService.getCommitLog(repoA);
    assert.equal(commitsA.length, 1);
    assert.equal(commitsA[0].gitSyncState, 'pushed');
    assert.equal(commitsA[0].syncTarget, 'gdrive');

    // Restore into repoB from bundle
    await gitService.initRepo(repoB);
    const mergeRes = await gitService.fetchAndMergeBundle(repoB, bundlePath);
    assert.equal(mergeRes.code, 0, mergeRes.stderr);
    assert.equal(fs.readFileSync(path.join(repoB, 'hello.txt'), 'utf-8').trim(), 'world');
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});

test('cloneRepoFromBundle restores multi-branch history, legacy --all bundles, keeps remotes empty, and rejects non-empty dirs', async () => {
  const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drivetree-clone-bundle-'));
  const srcRepo = path.join(baseTmp, 'src');
  const modernClone = path.join(baseTmp, 'modern-clone');
  const legacyClone = path.join(baseTmp, 'legacy-clone');
  const nonEmptyDir = path.join(baseTmp, 'non-empty');
  const modernBundle = path.join(baseTmp, 'modern.bundle');
  const legacyBundle = path.join(baseTmp, 'legacy.bundle');

  try {
    await gitService.initRepo(srcRepo);
    await runCommand('git', ['config', 'user.name', 'DriveTree Test'], { cwd: srcRepo });
    await runCommand('git', ['config', 'user.email', 'test@drivetree.local'], { cwd: srcRepo });
    fs.writeFileSync(path.join(srcRepo, 'main.txt'), 'main v1\n');
    await gitService.stageFiles(srcRepo, ['main.txt']);
    await gitService.commitChanges(srcRepo, 'initial main');

    const brRes = await gitService.createBranch(srcRepo, 'feat/demo');
    assert.equal(brRes.code, 0, brRes.stderr);
    fs.writeFileSync(path.join(srcRepo, 'feat.txt'), 'feature work\n');
    await gitService.stageFiles(srcRepo, ['feat.txt']);
    await gitService.commitChanges(srcRepo, 'feature commit');

    await gitService.checkoutTarget(srcRepo, 'main');

    // Modern bundle created with `HEAD --all`
    const mRes = await gitService.createGitBundle(srcRepo, modernBundle);
    assert.equal(mRes.code, 0, mRes.stderr);

    // Legacy bundle created with `--all` only (no explicit HEAD ref)
    const lRes = await runCommand('git', ['bundle', 'create', legacyBundle, '--all'], { cwd: srcRepo });
    assert.equal(lRes.code, 0, lRes.stderr);

    // Non-empty directory guard
    fs.mkdirSync(nonEmptyDir, { recursive: true });
    fs.writeFileSync(path.join(nonEmptyDir, 'existing.txt'), 'keep me');
    const badClone = await gitService.cloneRepoFromBundle(modernBundle, nonEmptyDir);
    assert.notEqual(badClone.code, 0);

    // Clone modern bundle
    const okModern = await gitService.cloneRepoFromBundle(modernBundle, modernClone);
    assert.equal(okModern.code, 0, okModern.stderr);
    assert.equal(fs.readFileSync(path.join(modernClone, 'main.txt'), 'utf-8').trim(), 'main v1');

    const summaryModern = await gitService.getRepoSummary(modernClone);
    assert.equal(summaryModern.remotes.length, 0);
    assert.ok(summaryModern.branches.some((b) => b.name === 'main'));
    assert.ok(summaryModern.branches.some((b) => b.name === 'feat/demo'));

    const statusModern = await gitService.getWorkingStatus(modernClone);
    assert.equal(statusModern.staged.length, 0);
    assert.equal(statusModern.unstaged.length, 0);

    // Clone legacy bundle without HEAD ref
    const okLegacy = await gitService.cloneRepoFromBundle(legacyBundle, legacyClone);
    assert.equal(okLegacy.code, 0, okLegacy.stderr);
    assert.equal(fs.readFileSync(path.join(legacyClone, 'main.txt'), 'utf-8').trim(), 'main v1');
    const summaryLegacy = await gitService.getRepoSummary(legacyClone);
    assert.equal(summaryLegacy.remotes.length, 0);
    assert.ok(summaryLegacy.branches.some((b) => b.name === 'main'));
    assert.ok(summaryLegacy.branches.some((b) => b.name === 'feat/demo'));
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});

test('applyGDriveLocalCredentials writes .dvc/config.local without modifying tracked .dvc/config', async () => {
  const baseTmp = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'drivetree-apply-cred-'))
  );
  const srcRepo = path.join(baseTmp, 'src');
  const clonedRepo = path.join(baseTmp, 'cloned');
  const bundlePath = path.join(baseTmp, 'repo.bundle');

  try {
    await gitService.initRepo(srcRepo);
    await runCommand('git', ['config', 'user.name', 'DriveTree Test'], { cwd: srcRepo });
    await runCommand('git', ['config', 'user.email', 'test@drivetree.local'], { cwd: srcRepo });

    const cfgRes = await dvcService.configureGDriveRemote(srcRepo, {
      remoteName: 'mygdrive',
      folderInput: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
      subpath: 'SampleProject',
      authMode: 'custom_oauth',
      clientId: 'orig-client.apps.googleusercontent.com',
      clientSecret: 'orig-secret-placeholder',
    });
    assert.equal(cfgRes.code, 0, cfgRes.stderr);

    await gitService.stageFiles(srcRepo, ['.dvc/.gitignore', '.dvc/config']);
    await gitService.commitChanges(srcRepo, 'add dvc config');

    const bundleRes = await gitService.createGitBundle(srcRepo, bundlePath);
    assert.equal(bundleRes.code, 0, bundleRes.stderr);

    const cloneRes = await gitService.cloneRepoFromBundle(bundlePath, clonedRepo);
    assert.equal(cloneRes.code, 0, cloneRes.stderr);

    const beforeCfg = fs.readFileSync(path.join(clonedRepo, '.dvc', 'config'), 'utf-8');
    const credRes = await dvcService.applyGDriveLocalCredentials(
      clonedRepo,
      'gdrive://1AbCdEfGhIjKlMnOpQrStUvWxYz012345/SampleProject',
      {
        authMode: 'custom_oauth',
        clientId: 'cloned-client.apps.googleusercontent.com',
        clientSecret: 'cloned-secret-placeholder',
      }
    );
    assert.equal(credRes.code, 0, credRes.stderr);

    const afterCfg = fs.readFileSync(path.join(clonedRepo, '.dvc', 'config'), 'utf-8');
    assert.equal(afterCfg, beforeCfg);

    const localText = fs.readFileSync(path.join(clonedRepo, '.dvc', 'config.local'), 'utf-8');
    assert.ok(localText.includes('cloned-client.apps.googleusercontent.com'));

    // .dvc/config.local is gitignored so working tree must stay clean
    const status = await gitService.getWorkingStatus(clonedRepo);
    assert.equal(status.staged.length, 0);
    assert.equal(status.unstaged.length, 0);
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});

test('ensureDirExists safely handles drive roots without EPERM and creates nested directories', () => {
  const driveRoot = path.parse(os.tmpdir()).root;
  assert.doesNotThrow(() => gitService.ensureDirExists(driveRoot));

  const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drivetree-mkdir-'));
  try {
    const nested = path.join(baseTmp, 'a', 'b', 'c');
    gitService.ensureDirExists(nested);
    assert.equal(fs.existsSync(nested), true);
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});

test('checkAppUpdate and performAppUpdate detect incoming commits, guard dirty trees, and fast-forward', async () => {
  const baseTmp = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'drivetree-app-update-'))
  );
  const bareOrigin = path.join(baseTmp, 'origin.git');
  const upstreamDev = path.join(baseTmp, 'upstream-dev');
  const localApp = path.join(baseTmp, 'local-app');

  try {
    await runCommand('git', ['init', '--bare', '-b', 'main', bareOrigin]);
    await gitService.cloneRepo(bareOrigin, upstreamDev);
    await runCommand('git', ['config', 'user.name', 'DriveTree Test'], { cwd: upstreamDev });
    await runCommand('git', ['config', 'user.email', 'test@drivetree.local'], { cwd: upstreamDev });

    fs.writeFileSync(path.join(upstreamDev, 'app.txt'), 'v1\n');
    await gitService.stageFiles(upstreamDev, ['app.txt']);
    await gitService.commitChanges(upstreamDev, 'chore: v1 release');
    await runCommand('git', ['push', '-u', 'origin', 'main'], { cwd: upstreamDev });

    await gitService.cloneRepo(bareOrigin, localApp);
    const upToDate = await appUpdateService.checkAppUpdate(localApp);
    assert.equal(upToDate.ok, true, upToDate.error);
    assert.equal(upToDate.behindCount, 0);
    assert.equal(upToDate.hasLocalChanges, false);

    // Push a newer commit from upstreamDev
    fs.writeFileSync(path.join(upstreamDev, 'app.txt'), 'v2\n');
    await gitService.stageFiles(upstreamDev, ['app.txt']);
    await gitService.commitChanges(upstreamDev, 'feat: v2 update');
    await runCommand('git', ['push', 'origin', 'main'], { cwd: upstreamDev });

    const checkV2 = await appUpdateService.checkAppUpdate(localApp);
    assert.equal(checkV2.ok, true, checkV2.error);
    assert.equal(checkV2.behindCount, 1);
    assert.equal(checkV2.incomingCommits.length, 1);
    assert.equal(checkV2.incomingCommits[0].subject, 'feat: v2 update');

    // Dirty tree guard
    fs.writeFileSync(path.join(localApp, 'dirty.txt'), 'temp change');
    const blocked = await appUpdateService.performAppUpdate(localApp, { skipBuild: true });
    assert.equal(blocked.ok, false);
    fs.rmSync(path.join(localApp, 'dirty.txt'), { force: true });

    // Clean fast-forward update
    const updated = await appUpdateService.performAppUpdate(localApp, { skipBuild: true });
    assert.equal(updated.ok, true, updated.error);
    assert.equal(updated.updated, true);
    assert.notEqual(updated.oldSha, updated.newSha);
    assert.equal(fs.readFileSync(path.join(localApp, 'app.txt'), 'utf-8').trim(), 'v2');

    const afterCheck = await appUpdateService.checkAppUpdate(localApp);
    assert.equal(afterCheck.ok, true);
    assert.equal(afterCheck.behindCount, 0);
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});
