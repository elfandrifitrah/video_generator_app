import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nodeModulesDir = join(rootDir, 'node_modules');

function ensureDir(dirPath) {
  mkdirSync(dirPath, { recursive: true });
}

function copyFile(src, dest) {
  if (!existsSync(src)) {
    throw new Error(`Required asset not found: ${src}`);
  }
  ensureDir(dirname(dest));
  cpSync(src, dest);
}

function prepareFfmpegAssets() {
  const mtSrcDir = join(nodeModulesDir, '@ffmpeg', 'core-mt', 'dist', 'esm');
  const stSrcDir = join(nodeModulesDir, '@ffmpeg', 'core', 'dist', 'esm');
  const mtDestDir = join(rootDir, 'public', 'ffmpeg', 'mt');
  const stDestDir = join(rootDir, 'public', 'ffmpeg', 'st');

  const mtFiles = ['ffmpeg-core.js', 'ffmpeg-core.wasm', 'ffmpeg-core.worker.js'];
  for (const file of mtFiles) {
    copyFile(join(mtSrcDir, file), join(mtDestDir, file));
  }

  const stFiles = ['ffmpeg-core.js', 'ffmpeg-core.wasm'];
  for (const file of stFiles) {
    copyFile(join(stSrcDir, file), join(stDestDir, file));
  }

  console.log(
    '[prepare-assets] Copied self-hosted @ffmpeg/core-mt and @ffmpeg/core into public/ffmpeg/',
  );
}

function prepareFontAssets() {
  const fontsDestDir = join(rootDir, 'public', 'fonts');
  ensureDir(fontsDestDir);

  const fontPackages = [
    { pkg: '@fontsource/fredoka', prefix: 'fredoka-latin-' },
    { pkg: '@fontsource/plus-jakarta-sans', prefix: 'plus-jakarta-sans-latin-' },
  ];

  let copiedCount = 0;
  for (const { pkg, prefix } of fontPackages) {
    const filesDir = join(nodeModulesDir, ...pkg.split('/'), 'files');
    if (!existsSync(filesDir)) {
      throw new Error(`Font package files directory not found: ${filesDir}`);
    }
    const entries = readdirSync(filesDir).filter(
      (name) => name.startsWith(prefix) && name.endsWith('.woff2'),
    );
    if (entries.length === 0) {
      throw new Error(`No matching .woff2 files found in ${filesDir}`);
    }
    for (const entry of entries) {
      copyFile(join(filesDir, entry), join(fontsDestDir, entry));
      copiedCount += 1;
    }
  }

  console.log(
    `[prepare-assets] Copied ${copiedCount} self-hosted OFL .woff2 font files into public/fonts/`,
  );
}

prepareFfmpegAssets();
prepareFontAssets();
