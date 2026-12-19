# dsh-sandbox-pty-fix

English | [中文](README.zh.md)

A DeepSeek Harness (DSH) bundle plugin for Windows: it makes the persistent `pwsh` terminal work again while the **restricted-token sandbox** (workspace-write / read-only) is active.

## Symptom

On Windows, with the sandbox mode set to `workspace-write` (or `read-only`), the persistent `pwsh` tool fails almost immediately with:

```
PTY shell exited during startup
```

Turning the sandbox off (`danger-full-access`) makes it work again — so the failure lives in the sandboxed PTY path, not in your PowerShell installation.

## Cause

The persistent `pwsh` tool runs through `dsh-terminal-bash`, which starts the shell in a ConPTY via `node-pty`. Under a restricted policy, `sandbox.confine()` wraps the shell argv into the Windows ACL runner chain:

```
[Electron.exe, dsh-sandbox-windows-acl/lib/runner.js, --workspace …, --temp …, --mode …, --, pwsh …]
```

`Electron.exe` is a GUI-subsystem program. As a direct ConPTY child its standard handles are not bound: `GetStdHandle(STD_INPUT_HANDLE / STD_OUTPUT_HANDLE / STD_ERROR_HANDLE)` all return `NULL`, and even `CONIN$` / `CONOUT$` cannot be opened. The runner (`@deepseek-ai/dsh-win32-process`'s `inheritedStandardHandles()`) requires all three handles and bails out with:

```
windows-acl-run: GetStdHandle failed (Win32 0): null stdin handle
```

…exiting 127, which `terminal-bash` reports as `PTY shell exited during startup`.

A console-subsystem `node.exe` started as a ConPTY child does get valid handles (`in=100, out=104, err=108, isTTY=true`). That is the insight this plugin uses.

## What the plugin does

It does **not** touch the DSH installation. It registers a tiny Cordis plugin (`inject: ['sandbox']`) that wraps `ctx.sandbox.confine()` and, after calling the original, swaps the runner host:

```
Before: [Electron.exe, runner.js, --workspace …, --, pwsh …]
After:  [node.exe, runner-shim.cjs, Electron.exe, runner.js, --workspace …, --, pwsh …]
```

`node.exe` is DSH's own bundled console-subsystem Node; `runner-shim.cjs` then spawns the original Electron-as-node runner with `stdio: 'inherit'`, so the ConPTY handles flow through to the actual shell.

Everything about the confinement — the restricted token, the ACL write grants, `--write-sid` / `--temp-write-sid`, the private temp directory — is still done by the original runner. **The sandbox strength is unchanged.**

## Requirements

- Windows
- DSH Desktop, where the bundled Node lives at `<install dir>/resources/runtime/primary-runtime/dependencies/node/bin/node.exe` (verified on DSH Desktop 44.11.5). If your layout differs, set `DSH_PTY_FIX_NODE_EXE` to a console-subsystem `node.exe`.

## Install

From the in-app plugin manager, or:

```sh
dsh plugin --profile <profile> add dsh-sandbox-pty-fix
```

Then restart DSH.

## Verify

Switch the permission preset back to `workspace-write` (or `read-only`) and call the `pwsh` tool. It should now start normally, while writes outside the workspace are still denied.

Change the permission preset while the session is open may be refused by DSH while a persistent terminal exists — restart DSH first if so.

## Troubleshooting

- If DSH's log shows `sandbox-pty-stdio-fix: 未找到 node.exe`, the bundled Node could not be located — set `DSH_PTY_FIX_NODE_EXE` to a `node.exe` path and restart.
- If the plugin is loaded but the error is unchanged, DSH's runner argv shape changed: the plugin passes non-matching argv through untouched by design and this issue is worth reporting.

## How it is cancelled

Uninstall the plugin, or disable it in the plugin manager. The `ctx.effect` disposer restores the original `sandbox.confine`.

## Known limitations

- Windows only (no-op elsewhere).
- Relies on the current Windows ACL runner argv shape `[execPath, runner.js, …]`; if a future DSH hosts the runner differently, the patch silently steps aside.
- The same ConPTY limitation is upstream in DSH; this plugin is a runtime shim until DSH itself fixes it.

## License

MIT
