import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildGDriveRemoteUrl,
  extractGDriveFolderId,
  normalizeGDriveSubpath,
  parseDvcYaml,
  parseGDriveRemoteUrl,
} from '../electron/services/dvcService';
import { loadConfig, saveConfig } from '../electron/services/store';
import type { CommitRecord } from '../electron/types';
import { computeGraphLayout } from '../src/utils/graphLayout';

test('extractGDriveFolderId extracts raw IDs, URLs, and gdrive:// URIs', () => {
  assert.equal(extractGDriveFolderId('1A9xK_mZpQ8vL2nR4tW7yH3cJ6fD0sE'), '1A9xK_mZpQ8vL2nR4tW7yH3cJ6fD0sE');
  assert.equal(
    extractGDriveFolderId('https://drive.google.com/drive/folders/1A9xK_mZpQ8vL2nR4tW7yH3cJ6fD0sE?usp=sharing'),
    '1A9xK_mZpQ8vL2nR4tW7yH3cJ6fD0sE'
  );
  assert.equal(
    extractGDriveFolderId('https://drive.google.com/drive/u/1/folders/abc_XYZ-123'),
    'abc_XYZ-123'
  );
  assert.equal(extractGDriveFolderId('gdrive://folder999/sub'), 'folder999');
});

test('normalizeGDriveSubpath, buildGDriveRemoteUrl, and parseGDriveRemoteUrl handle subpaths cleanly', () => {
  assert.equal(normalizeGDriveSubpath('/SampleProject/'), 'SampleProject');
  assert.equal(normalizeGDriveSubpath('org\\..\\team/./assets\\'), 'org/team/assets');
  assert.equal(normalizeGDriveSubpath('   '), '');

  assert.equal(
    buildGDriveRemoteUrl(
      'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz012345?usp=sharing',
      'SampleProject'
    ),
    'gdrive://1AbCdEfGhIjKlMnOpQrStUvWxYz012345/SampleProject'
  );
  assert.equal(
    buildGDriveRemoteUrl('1AbCdEfGhIjKlMnOpQrStUvWxYz012345', ''),
    'gdrive://1AbCdEfGhIjKlMnOpQrStUvWxYz012345'
  );

  assert.deepEqual(
    parseGDriveRemoteUrl('gdrive://1AbCdEfGhIjKlMnOpQrStUvWxYz012345/SampleProject/sub'),
    { folderId: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345', subpath: 'SampleProject/sub' }
  );
  assert.deepEqual(parseGDriveRemoteUrl('gdrive://1AbCdEfGhIjKlMnOpQrStUvWxYz012345'), {
    folderId: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
    subpath: '',
  });
});

test('parseDvcYaml parses single file and directory .dvc YAML', () => {
  const fileYaml = `outs:
- md5: e91a4f7c8b2d10394a55f2e10c849102
  size: 1048576
  hash: md5
  path: weights.safetensors
`;
  const parsedFile = parseDvcYaml(fileYaml);
  assert.ok(parsedFile);
  assert.equal(parsedFile.outPath, 'weights.safetensors');
  assert.equal(parsedFile.md5, 'e91a4f7c8b2d10394a55f2e10c849102');
  assert.equal(parsedFile.sizeBytes, 1048576);
  assert.equal(parsedFile.sizeFormatted, '1.00 MB');

  const dirYaml = `outs:
- md5: 44c910a2f8d331b8e90211a7c65d1980.dir
  size: 52428800
  nfiles: 120
  hash: md5
  path: dataset_v2
`;
  const parsedDir = parseDvcYaml(dirYaml);
  assert.ok(parsedDir);
  assert.equal(parsedDir.outPath, 'dataset_v2');
  assert.equal(parsedDir.nfiles, 120);
  assert.equal(parsedDir.sizeFormatted, '50.0 MB');
});

test('computeGraphLayout assigns lanes for linear, fork, and merge commits', () => {
  const commits: CommitRecord[] = [
    {
      sha: 'c4',
      shortSha: 'c4',
      parents: ['c3', 'c2'],
      author: 'u',
      relativeTime: '1m',
      message: 'merge feat',
      refs: ['HEAD -> main'],
      hasDvc: true,
      dvcFiles: ['a.dvc'],
      files: [],
      gitSyncState: 'localOnly',
    },
    {
      sha: 'c3',
      shortSha: 'c3',
      parents: ['c1'],
      author: 'u',
      relativeTime: '2m',
      message: 'main commit',
      refs: [],
      hasDvc: false,
      dvcFiles: [],
      files: [],
      gitSyncState: 'localOnly',
    },
    {
      sha: 'c2',
      shortSha: 'c2',
      parents: ['c1'],
      author: 'u',
      relativeTime: '3m',
      message: 'feat commit',
      refs: ['feat'],
      hasDvc: false,
      dvcFiles: [],
      files: [],
      gitSyncState: 'localOnly',
    },
    {
      sha: 'c1',
      shortSha: 'c1',
      parents: [],
      author: 'u',
      relativeTime: '4m',
      message: 'init',
      refs: [],
      hasDvc: false,
      dvcFiles: [],
      files: [],
      gitSyncState: 'localOnly',
    },
  ];

  const rows = computeGraphLayout(commits);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].lane, 0);
  assert.equal(rows[0].isMerge, true);
  assert.equal(rows[1].lane, 0);
  assert.equal(rows[2].lane, 1);
  assert.equal(rows[3].lane, 0);
});

test('saveConfig and loadConfig persist and sanitize gdriveDefault preset', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drivetree-store-'));
  try {
    saveConfig(tmpDir, {
      openRepos: ['D:/Project_S'],
      activeRepo: 'D:/Project_S',
      theme: 'dark',
      largeFileThresholdMB: 25,
      gdriveDefault: {
        remoteName: ' mygdrive ',
        folderInput: ' 1SUFvejmSoVACX2geUZWrvDpIyHNGyyxQ ',
        useAutoSubfolder: true,
        authMode: 'custom_oauth',
        clientId: ' test-id.apps.googleusercontent.com ',
        clientSecret: ' test-secret ',
      },
    });

    const loaded = loadConfig(tmpDir);
    assert.deepEqual(loaded.gdriveDefault, {
      remoteName: 'mygdrive',
      folderInput: '1SUFvejmSoVACX2geUZWrvDpIyHNGyyxQ',
      useAutoSubfolder: true,
      authMode: 'custom_oauth',
      clientId: 'test-id.apps.googleusercontent.com',
      clientSecret: 'test-secret',
      serviceAccountPath: undefined,
    });

    // Empty folderInput should be dropped instead of producing a broken preset
    saveConfig(tmpDir, {
      openRepos: [],
      activeRepo: null,
      theme: 'dark',
      largeFileThresholdMB: 50,
      gdriveDefault: {
        remoteName: 'mygdrive',
        folderInput: '   ',
        useAutoSubfolder: true,
        authMode: 'default_oauth',
      },
    });
    const loadedEmpty = loadConfig(tmpDir);
    assert.equal(loadedEmpty.gdriveDefault, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
