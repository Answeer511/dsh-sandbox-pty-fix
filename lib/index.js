/**
 * dsh-sandbox-pty-fix —— 让 Windows「受限令牌沙箱」在 ConPTY（持久 pwsh 终端）下也能启动 PowerShell。
 *
 * 背景（实测结论）：
 *   持久 pwsh 工具走 dsh-terminal-bash（node-pty / ConPTY），受限模式下 confine() 把 argv 包成
 *   [Electron.exe, dsh-sandbox-windows-acl/lib/runner.js, --workspace …, --temp …, --mode …, --, pwsh …]。
 *   Electron 是 GUI 子系统程序，作为 ConPTY 的直接子进程时拿不到控制台标准句柄
 *   （GetStdHandle(-10/-11/-12) 全是 NULL），runner 因此在
 *   dsh-win32-process 的 inheritedStandardHandles() 里抛
 *   "GetStdHandle failed (Win32 0): null stdin handle" 并以 127 退出，
 *   terminal-bash 只看到 session_exit → 报 "PTY shell exited during startup"。
 *
 * 本插件不改 DSH 安装目录里的任何文件，只在运行时把 confine() 返回的 argv 前两项
 * （Electron.exe + runner.js）换成「DSH 自带 node.exe + runner-shim.cjs」，
 * 由控制台子系统的 node.exe 承接 ConPTY 的标准句柄，再用 stdio:'inherit' 拉起原 runner。
 * 受限令牌与 ACL 授权仍完全由原 runner（dsh-sandbox-windows-acl）完成，隔离强度不变。
 *
 * 容错：任何一步不成立（非 Windows、找不到 node.exe、argv 形状不是 Electron+runner）
 * 都原样透传，不做任何干预。
 */

import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'sandbox-pty-stdio-fix';
export const inject = ['sandbox'];

/** runner-shim.cjs 与本文件同目录。 */
const SHIM = fileURLToPath(new URL('./runner-shim.cjs', import.meta.url));

/** 找 DSH 自带的 node.exe（控制台子系统，才能作为 ConPTY 子进程拿到控制台句柄）。 */
function findNodeExe() {
  const candidates = [
    process.env.DSH_PTY_FIX_NODE_EXE,
    // 宿主是 Electron 时：<安装目录>\resources\runtime\primary-runtime\dependencies\node\bin\node.exe
    join(
      dirname(process.execPath),
      'resources',
      'runtime',
      'primary-runtime',
      'dependencies',
      'node',
      'bin',
      'node.exe',
    ),
    // 宿主本身就是 node.exe（离线自测/纯 Node 环境）：自己就是控制台子系统，直接用。
    basename(process.execPath).toLowerCase() === 'node.exe' ? process.execPath : undefined,
    'C:\\Program Files\\nodejs\\node.exe',
  ].filter((candidate) => typeof candidate === 'string' && candidate.length > 0);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export function apply(ctx) {
  if (process.platform !== 'win32') return;

  const sandbox = typeof ctx.get === 'function' ? ctx.get('sandbox') ?? ctx.sandbox : ctx.sandbox;
  if (sandbox === undefined || typeof sandbox.confine !== 'function') return;

  const nodeExe = findNodeExe();
  if (nodeExe === undefined) {
    ctx.logger?.warn?.('sandbox-pty-stdio-fix: 未找到 node.exe，补丁未生效（沙箱 PTY 仍会启动失败）');
    return;
  }

  const electron = process.execPath;
  const originalConfine = sandbox.confine;

  const patchedConfine = async function (argv, policy, signal) {
    const result = await originalConfine.call(this, argv, policy, signal);
    const list = result?.argv;
    // 只处理「Electron.exe + runner 入口」这种形状；其他（已是 node.exe、或 operator runnerCommand）原样透传。
    if (!Array.isArray(list) || list.length < 2 || list[0] !== electron) return result;
    const [host, runnerEntry, ...rest] = list;
    return {
      ...result,
      argv: [nodeExe, SHIM, host, runnerEntry, ...rest],
    };
  };

  sandbox.confine = patchedConfine;

  // 卸载时还原，避免热更新/停用插件后留下野补丁。
  ctx.effect?.(() => () => {
    if (sandbox.confine === patchedConfine) sandbox.confine = originalConfine;
  });
}
