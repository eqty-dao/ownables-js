import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';

const pkg = process.argv[2]?.trim();

if (!pkg) {
  throw new Error('Usage: yarn test:manifest <pkg>');
}

if (!/^[a-zA-Z0-9_-]+$/.test(pkg)) {
  throw new Error(`Invalid package name: ${pkg}`);
}

const baseDir = resolve('ownables', pkg);
const manifestPath = resolve(baseDir, 'artifacts', 'code-hash-manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

const assertDossierMethods = (querySchema, executeSchema) => {
  for (const [label, schema, expected] of [
    ['query', querySchema, ['get_info', 'get_metadata', 'get_attachments', 'is_closed']],
    ['execute', executeSchema, ['transfer', 'attach', 'close']],
  ]) {
    const methods = schema.oneOf?.flatMap((entry) => entry.required ?? []).sort() ?? [];
    if (JSON.stringify(methods) !== JSON.stringify(expected.sort())) {
      throw new Error(`Unexpected Dossier ${label} methods: ${JSON.stringify(methods)}`);
    }
  }
};

if (!manifest.codeHash || !/^0x[0-9a-fA-F]{64}$/.test(manifest.codeHash)) {
  throw new Error(
    `Invalid code hash manifest at ${manifestPath}: expected 0x-prefixed 64-byte hash`
  );
}

if (!manifest.generatedAt) {
  throw new Error(`Missing generatedAt in ${manifestPath}`);
}

if (manifest.artifact && typeof manifest.artifact !== 'string') {
  throw new Error(`Invalid artifact in ${manifestPath}: expected string`);
}

if (typeof manifest.artifact === 'string') {
  const artifactPath = resolve(baseDir, 'artifacts', manifest.artifact);
  if (existsSync(artifactPath)) {
    const artifact = readFileSync(artifactPath);
    const actualCodeHash = `0x${createHash('sha256').update(artifact).digest('hex')}`;

    if (actualCodeHash.toLowerCase() !== String(manifest.codeHash).toLowerCase()) {
      throw new Error(
        `Code hash mismatch for ${pkg}: manifest=${manifest.codeHash}, actual=${actualCodeHash}`
      );
    }
  }
}

if (pkg === 'dossier') {
  const zipPath = resolve('ownables', `${pkg}.zip`);
  if (!existsSync(zipPath)) {
    throw new Error(`Missing built package zip for ${pkg}: ${zipPath}`);
  }

  const zip = await JSZip.loadAsync(readFileSync(zipPath));
  const files = Object.keys(zip.files);
  if (files.includes('index.html')) {
    throw new Error('Dossier package must not include index.html');
  }

  const packageJsonText = await zip.file('package.json')?.async('string');
  const querySchemaText = await zip.file('query_msg.json')?.async('string');
  const executeSchemaText = await zip.file('execute_msg.json')?.async('string');

  if (!packageJsonText || !querySchemaText || !executeSchemaText) {
    throw new Error(
      'Dossier package zip must include package.json, query_msg.json, and execute_msg.json'
    );
  }

  const packageJson = JSON.parse(packageJsonText);
  const querySchema = JSON.parse(querySchemaText);
  const executeSchema = JSON.parse(executeSchemaText);

  assertDossierMethods(querySchema, executeSchema);

  if (JSON.stringify(packageJson.keywords ?? []) !== JSON.stringify(['internal'])) {
    throw new Error(
      `Dossier package.json must contain keywords ["internal"], got ${JSON.stringify(packageJson.keywords ?? [])}`
    );
  }
}

if (pkg === 'dossier') {
  const zipPath = resolve('ownables', `${pkg}.zip`);
  const zipListing = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (zipListing.some((entry) => entry.endsWith('index.html'))) {
    throw new Error(`Dossier package must omit index.html, but ${zipPath} still contains it`);
  }

  const querySchemaPath = resolve(baseDir, 'schema', 'query_msg.json');
  const executeSchemaPath = resolve(baseDir, 'schema', 'execute_msg.json');
  const querySchema = JSON.parse(readFileSync(querySchemaPath, 'utf8'));
  const executeSchema = JSON.parse(readFileSync(executeSchemaPath, 'utf8'));
  assertDossierMethods(querySchema, executeSchema);
}

console.log(`manifest is valid for ${pkg}`);
