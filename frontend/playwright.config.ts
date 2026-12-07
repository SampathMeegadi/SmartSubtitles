import { defineConfig } from '@playwright/test';

const isWin = process.platform === 'win32';
const py = isWin ? '.venv/Scripts/python' : 'python';

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  use: { baseURL: 'http://localhost:5173', trace: 'retain-on-failure' },
  webServer: [
    {
      command: `${py} -m uvicorn app.main:app --port 8000`,
      cwd: '../backend',
      url: 'http://localhost:8000/api/health',
      env: { QUEUE_MODE: 'inline', DATABASE_URL: 'sqlite+aiosqlite:///./e2e.db' },
      reuseExistingServer: !process.env.CI,
    },
    { command: 'npm run dev', url: 'http://localhost:5173', reuseExistingServer: !process.env.CI },
  ],
});
