import { networkInterfaces } from "node:os";
import type { NextConfig } from "next";

// 同じWi-Fiのスマホから開発サーバーを開けるように、このPCのLANアドレスを許可する（開発時だけ有効な設定）
const lanAddresses = Object.values(networkInterfaces())
  .flatMap((addresses) => addresses ?? [])
  .filter((address) => address.family === "IPv4" && !address.internal)
  .map((address) => address.address);

const nextConfig: NextConfig = {
  allowedDevOrigins: lanAddresses,
  // 登録済みの帳票は実行時にファイルとして読むため、配置用の出力に含める
  outputFileTracingIncludes: {
    "/**": ["./forms/**/*"],
    "/pdfjs/**": ["./node_modules/pdfjs-dist/{cmaps,iccs,standard_fonts,wasm}/*"],
  },
};

export default nextConfig;
