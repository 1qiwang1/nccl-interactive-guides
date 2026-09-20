import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "NCCL Source Atlas",
    template: "%s · NCCL Source Atlas",
  },
  description:
    "围绕 Communicator、Topology、Transport、Planner、Kernel 与 Proxy 的 NCCL 2.30.7-1 源码精读站点。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
