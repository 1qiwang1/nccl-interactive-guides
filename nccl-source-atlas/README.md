# NCCL Source Atlas

面向 NCCL `2.30.7-1` 的中文源码精读站点。内容按真实执行链组织为 9 个专题，
每一讲都包含概念边界、调用链、关键判断和当前代码库中的源码定位。

## 本地运行

需要 Node.js `>=22.13.0`：

```bash
npm install
npm run dev
```

打开 `http://localhost:3000/`。

## 验证

```bash
npm run build
npm test
```

页面仅面向桌面端，建议浏览器窗口宽度不低于 `1240px`。内容数据集中在
`app/content.ts`，页面结构在 `app/Atlas.tsx`，视觉系统在 `app/globals.css`。
