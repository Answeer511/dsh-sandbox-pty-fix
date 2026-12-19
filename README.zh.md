<img width="1003" height="663" alt="image" src="https://github.com/user-attachments/assets/ded92f01-7852-4145-8a34-a8b98d99d9c9" /># dsh-sandbox-pty-fix

[English](README.md) | 中文

DeepSeek Harness (DSH) 的 Windows 插件：让 **受限令牌沙箱**（workspace-write / read-only）下也能正常使用持久 `pwsh` 终端。

## 症状

在 Windows 上把沙箱模式设为 `workspace-write`（或 `read-only`）后，持久 `pwsh` 工具几乎立刻就报错：

```
PTY shell exited during startup
```
<img width="1003" height="663" alt="image" src="https://github.com/user-attachments/assets/ad82eb73-ced0-4c74-be3e-5eda775b84fb" />

把沙箱关掉（`danger-full-access`）就正常 —— 说明问题出在沙箱化的 PTY 路径上，不是 PowerShell 安装的问题。

## 原因

持久 `pwsh` 工具走 `dsh-terminal-bash`，通过 `node-pty` 在 ConPTY 里起 shell。受限模式下 `sandbox.confine()` 会把 shell 的 argv 包进 Windows ACL runner 链：

```
[Electron.exe, dsh-sandbox-windows-acl/lib/runner.js, --workspace …, --temp …, --mode …, --, pwsh …]
```

`Electron.exe` 是 GUI 子系统程序。作为 ConPTY 的直接子进程时，它的标准句柄没有绑定：`GetStdHandle(STD_INPUT_HANDLE / STD_OUTPUT_HANDLE / STD_ERROR_HANDLE)` 全是 `NULL`，连 `CONIN$` / `CONOUT$` 都打不开。runner（`@deepseek-ai/dsh-win32-process` 的 `inheritedStandardHandles()`）要求三个句柄齐全，于是抛出：

```
windows-acl-run: GetStdHandle failed (Win32 0): null stdin handle
```

并以 127 退出，`terminal-bash` 把它报告为 `PTY shell exited during startup`。

而控制台子系统的 `node.exe` 作为 ConPTY 子进程能拿到有效句柄（实测 `in=100, out=104, err=108, isTTY=true`）。本插件利用的正是这一点。

## 插件做的事

**不改 DSH 安装目录**。它注册一个很小的 Cordis 插件（`inject: ['sandbox']`），包装 `ctx.sandbox.confine()`，在调用原实现之后替换 runner 的宿主：

```
之前：[Electron.exe, runner.js, --workspace …, --, pwsh …]
之后：[node.exe, runner-shim.cjs, Electron.exe, runner.js, --workspace …, --, pwsh …]
```

`node.exe` 是 DSH 自带的控制台子系统 Node；`runner-shim.cjs` 再用 `stdio: 'inherit'` 拉起原来的 Electron-as-node runner，ConPTY 句柄随之一路传到真正的 shell。

受限令牌、ACL 写授权、`--write-sid` / `--temp-write-sid`、私有临时目录等全部仍由原 runner 完成，**隔离强度不变**。

## 要求

- Windows
- DSH 桌面版：自带的 Node 位于 `<安装目录>/resources/runtime/primary-runtime/dependencies/node/bin/node.exe`（在 DSH Desktop 44.11.5 上验证）。目录布局不同可用 `DSH_PTY_FIX_NODE_EXE` 指向一个控制台子系统的 `node.exe`。

## 安装

在应用内插件管理器安装，或：

```sh
dsh plugin --profile <profile> add dsh-sandbox-pty-fix
```

然后重启 DSH。

## 验证

把权限预设切回 `workspace-write`（或 `read-only`），再调用 `pwsh` 工具。应该能正常启动，同时工作区外的写入仍被拒绝。

若会话中已有持久终端，切换权限预设可能被 DSH 拒绝 —— 先重启 DSH 再切。

## 排查

- DSH 日志出现 `sandbox-pty-stdio-fix: 未找到 node.exe`：找不到自带 Node，请设置 `DSH_PTY_FIX_NODE_EXE` 后重启。
- 插件已加载但报错不变：说明 DSH 的 runner argv 形状变了 —— 形状不匹配时插件按设计原样透传，值得上报该问题。

## 卸载

在插件管理器里卸载或停用即可，`ctx.effect` 的清理函数会还原原始 `sandbox.confine`。

## 已知限制

- 仅 Windows（其他平台不做事）。
- 依赖当前 Windows ACL runner 的 argv 形状 `[execPath, runner.js, …]`；若未来 DSH 改变 runner 宿主，插件会静默让位。
- 根因在 DSH 上游（ConPTY 下的可见性问题），本插件是 DSH 自身修复前的运行时补丁。

## 许可

MIT
