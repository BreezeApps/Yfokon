import { execFileSync } from 'child_process';
import { writeFileSync } from 'fs';
import { join } from 'path';

// Date of the commit: two builds of one version must give the same application (F-Droid checks it)
function getBuildDate() {
  try {
    const seconds = execFileSync('git', ['log', '-1', '--format=%ct'], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
    if (seconds.trim()) return new Date(Number(seconds) * 1000);
  } catch {
    // No Git, as in the Docker image of the server
  }
  return new Date();
}

const buildDateISO = getBuildDate().toISOString(); // Format: 2025-02-21T15:30:45.123Z

const envContent = `VITE_BUILD_DATE=${buildDateISO}\n`;

try {
  writeFileSync(join(process.cwd(), '.env'), envContent, 'utf-8');
  console.log(`✓ Build date set to ${buildDateISO}`);
} catch (error) {
  console.error('Error writing .env file:', error);
  process.exit(1);
}

