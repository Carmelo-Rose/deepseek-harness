# Agent Note: 惰性加载 fs-ext 让会话租约在 Windows 上可加载

Status: implemented

[English](2026-09-04-fs-ext-lazy-import.md) | 中文

## Problem

`packages/session/session-persistence-jsonl/src/lease.ts` 在模块作用域静态导入 `fs-ext`，而 `fs-ext` 是 node-gyp 编译的原生依赖且没有预编译二进制。`lease.ts` 只在 POSIX 锁分支调用它——Windows 改用命名内核信号量——但顶层导入会强制 Node 在每个平台上加载原生绑定，因此在没有可用 node-gyp 工具链的机器上，整个持久化包即使从不使用该依赖也会加载失败。Windows 安装因此可能在一个它从不执行的锁路径上于模块加载阶段失败。

## Decision

`flockAsync` 在首次调用时惰性导入 `fs-ext`：模块作用域的值导入改为纯类型导入，函数在创建 promise 面之前用 `await import('fs-ext')` 解析运行时绑定。模块现在可以在所有平台加载而无需解析 `fs-ext` 原生绑定，绑定只在实际调用它的 POSIX 分支加载。[会话写租约](../../implemented/feature/2026-08-31-cross-process-session-write-lease.zh.md) note 记录锁设计；本 note 记录加载机制变更。

## Alternatives considered

**在每个机器上构建 `fs-ext`。** `fs-ext` 没有预编译二进制，因此没有 node-gyp 工具链的机器会在安装时编译它——同样的失败从模块加载移到了安装阶段，且发生在从不调用它的平台上。

**把 `fs-ext` 设为可选依赖并加模块作用域守卫。** 可选依赖语义与 `verify-optional-dependency-imports` 都拒绝模块作用域加载；本改动保持 `fs-ext` 为普通依赖，把加载推迟到调用点。

**在模块作用域按 `process.platform` 分支导入。** 任何模块作用域分支仍会在加载时执行；只有把延迟导入放在 POSIX 调用路径内部，才能让绑定完全不进入其他平台。

## Consequences

Windows 及其他非 POSIX 加载路径不再依赖 `fs-ext` 原生绑定：包可以在无法编译 `fs-ext` 的机器上加载，POSIX 锁分支仍在首次使用时解析固定的依赖。代价是 POSIX 路径上多一次 awaited 动态导入，以及一个纯类型静态导入。租约单元测试仍在 Windows 上以原有 mock 通过，而 Windows 正是本改动修复的加载路径。
