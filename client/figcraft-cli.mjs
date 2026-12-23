// Menjalankan figcraft-cli sebagai server MCP yang menempel ke jendela
// FigCraft yang terbuka. Dipakai mcp-guard.mjs dan list-documents.mjs.
//
//   FIGCRAFT_CLI_PATH      path figcraft-cli.exe
//   FIGCRAFT_CONTROL_PORT  port control FigCraft (default 7979)
import { spawn } from 'node:child_process';

export const cliPath = process.env.FIGCRAFT_CLI_PATH || '';

export function spawnCli(stderr = 'inherit') {
  const port = process.env.FIGCRAFT_CONTROL_PORT || '7979';
  return spawn(cliPath, ['mcp', '--attach', port, '--timeout', '300'], { stdio: ['pipe', 'pipe', stderr] });
}
