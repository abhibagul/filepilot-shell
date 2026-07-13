const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// Helper to get absolute path relative to project root
const getPath = (relPath) => path.join(__dirname, '..', relPath);

// 1. Parse version argument
const versionArg = process.argv[2];
if (!versionArg) {
  console.error('Error: Please specify the new version (e.g. node scripts/release.cjs 0.1.2)');
  process.exit(1);
}

// Strip leading 'v' if present
const newVersion = versionArg.startsWith('v') ? versionArg.slice(1) : versionArg;

// Validate semantic versioning format
const semverRegex = /^\d+\.\d+\.\d+(-[a-zA-Z0-9.]+)?$/;
if (!semverRegex.test(newVersion)) {
  console.error(`Error: Invalid version format "${newVersion}". Must match SemVer (e.g., 1.0.0 or 1.0.0-beta.1)`);
  process.exit(1);
}

console.log(`Starting release process for version: v${newVersion}...`);

try {
  // Check git status first to ensure working directory is clean
  const gitStatus = execSync('git status --porcelain', { encoding: 'utf8' }).trim();
  if (gitStatus !== '') {
    console.warn('Warning: Working directory is not clean. Committing version bump might include unstaged changes.');
    console.log(gitStatus);
  }

  // 2. Update package.json
  const pkgPath = getPath('package.json');
  console.log(`Updating ${pkgPath}...`);
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const oldVersion = pkg.version;
  pkg.version = newVersion;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  // 3. Update src-tauri/tauri.conf.json
  const tauriConfPath = getPath('src-tauri/tauri.conf.json');
  console.log(`Updating ${tauriConfPath}...`);
  const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'));
  tauriConf.version = newVersion;
  fs.writeFileSync(tauriConfPath, JSON.stringify(tauriConf, null, 2) + '\n', 'utf8');

  // 4. Update Cargo.toml (root workspace version)
  const cargoPath = getPath('Cargo.toml');
  console.log(`Updating ${cargoPath}...`);
  let cargoContent = fs.readFileSync(cargoPath, 'utf8');
  // Match version line under [workspace.package] at the start of a line
  const cargoVersionRegex = /(^version\s*=\s*")([^"]+)(")/m;
  if (!cargoVersionRegex.test(cargoContent)) {
    throw new Error('Could not find [workspace.package] version in Cargo.toml');
  }
  cargoContent = cargoContent.replace(cargoVersionRegex, `$1${newVersion}$3`);
  fs.writeFileSync(cargoPath, cargoContent, 'utf8');

  // 5. Update Cargo.lock by running cargo metadata or check
  console.log('Running cargo check to update Cargo.lock...');
  execSync('cargo check --workspace', { stdio: 'inherit' });

  // 6. Commit version bump
  console.log('Staging changes...');
  execSync('git add package.json package-lock.json Cargo.toml Cargo.lock src-tauri/tauri.conf.json');
  
  console.log('Creating commit...');
  execSync(`git commit -m "chore: bump version to ${newVersion}"`, { stdio: 'inherit' });

  // 7. Create tag
  const tagName = `v${newVersion}`;
  console.log(`Creating tag ${tagName}...`);
  execSync(`git tag -a ${tagName} -m "Version ${newVersion}"`, { stdio: 'inherit' });

  console.log('\n==================================================');
  console.log(`Successfully bumped version from ${oldVersion} to ${newVersion}!`);
  console.log(`Created git commit and tag: ${tagName} locally.`);
  console.log('==================================================\n');
  console.log('To publish and trigger the build on GitHub Actions, run:');
  console.log(`  git push origin main && git push origin ${tagName}`);
  console.log('\n(Alternatively, push using --follow-tags: git push origin main --follow-tags)');

} catch (err) {
  console.error('An error occurred during release process:', err.message);
  process.exit(1);
}
