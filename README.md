# NCCL 交互式源码导览

这个仓库收录两个基于 NCCL 2.30.7-1 的中文交互式网页，分别关注传统集合通信的完整执行链和 Device API 的设备端编程模型。

| 页面 | 内容 | 目录 |
| --- | --- | --- |
| NCCL Source Atlas | 9 个专题、71 讲，串起 Communicator 初始化、拓扑搜索、连接、算法与协议、GPU Kernel 和 Proxy，并用动态示意图辅助源码精读。 | `nccl-source-atlas/` |
| NCCL Device API 全景指南 | 介绍 LSA、Multimem、GIN、对称内存、资源生命周期与自定义 CUDA Kernel 中的通信原语，含交互式路径和资源实验台。 | `device-api-explorer/` |

`src/` 和 `docs/` 是网页引用的 NCCL 2.30.7-1 源码与文档，供本地对照阅读。NCCL 的许可证见 `NCCL-LICENSE.txt`。

## 本地启动

需要 Node.js 22.13.0 或更新版本。两个页面是独立的 `vinext` 项目，首次运行时分别安装依赖；之后可以在两个终端中同时启动：

```bash
# 终端 1：NCCL Source Atlas
cd nccl-source-atlas
npm ci
npm run dev -- --port 3100
```

打开 [http://localhost:3100/](http://localhost:3100/)。

```bash
# 终端 2：NCCL Device API 全景指南
cd device-api-explorer
npm ci
npm run dev -- --port 3101
```

打开 [http://localhost:3101/](http://localhost:3101/)。`npm ci` 只需要在首次安装依赖或锁文件更新后重新运行。停止服务时，在对应终端按 `Ctrl+C`。

## 验证

两个网页目录内均可运行 `npm test`，它会构建页面并执行各自的渲染检查。
