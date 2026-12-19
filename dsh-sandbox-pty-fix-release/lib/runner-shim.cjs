/**
 * runner-shim.cjs —— 由 DSH 自带的 node.exe（控制台子系统）执行。
 *
 * 为什么需要它：
 *   ConPTY 直接拉起 Electron.exe（GUI 子系统）时，子进程的 STD_INPUT/OUTPUT/ERROR 三个标准句柄
 *   全是 NULL，原 runner（dsh-sandbox-windows-acl/lib/runner.js）在取句柄时直接失败退出。
 *   由 node.exe 先接住 ConPTY 的控制台句柄，再用 stdio:'inherit' 拉起 Electron-as-node 的
 *   runner，子进程就能拿到有效句柄，受限令牌与 ACL 逻辑照常工作。
 *
 * 参数约定（由插件 index.js 拼出）：
 *   node.exe runner-shim.cjs <electron.exe> <runner.js> <原 runner 的其余参数…>
 *
 * 退出码：透传子进程退出码；启动失败打印 dsh-pty-shim 前缀并退出 127。
 */

'use strict';

const { spawn } = require('node:child_process');

const args = process.argv.slice(2);
const electron = args[0];
const runnerEntry = args[1];
const rest = args.slice(2);

if (typeof electron !== 'string' || electron.length === 0 || typeof runnerEntry !== 'string' || runnerEntry.length === 0) {
  process.stderr.write('dsh-pty-shim: missing electron/runner arguments\n');
  process.exit(127);
}

const child = spawn(electron, [runnerEntry, ...rest], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  windowsHide: true,
});

child.on('error', (error) => {
  process.stderr.write(`dsh-pty-shim: spawn failed: ${error && error.message ? error.message : String(error)}\n`);
  process.exit(127);
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.stderr.write(`dsh-pty-shim: child killed by ${signal}\n`);
    process.exit(1);
  }
  process.exit(code === null ? 1 : code);
});
