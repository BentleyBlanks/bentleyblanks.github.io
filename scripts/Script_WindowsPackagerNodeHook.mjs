// 跨 worktree 依赖解析钩子：当独立 worktree 未建立 node_modules 软链时，
// 通过 NODE_PACKAGER_MODULES 环境变量把 esbuild / sharp / @gpu-tex-enc/basis 等裸包名
// 重定向到共享 node_modules（主检出或父目录），无需污染或改动工作区。
import fs from "node:fs";
import path from "node:path";
import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const extraRoot = process.env.WINDOWS_PACKAGER_NODE_MODULES;
if (extraRoot && fs.existsSync(extraRoot)) {
  const resolvedRoot = path.resolve(extraRoot);
  const anchor = path.join(resolvedRoot, "__winpack_anchor__.cjs");
  const req = createRequire(anchor);
  const IsBare = (specifier) =>
    typeof specifier === "string"
    && !specifier.startsWith(".")
    && !specifier.startsWith("/")
    && !specifier.startsWith("node:")
    && !specifier.startsWith("file:")
    && !specifier.startsWith("data:")
    && !/^[A-Za-z]:[\\/]/.test(specifier);

  registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (originalError) {
        if (!IsBare(specifier)) throw originalError;
        try {
          const target = req.resolve(specifier);
          return nextResolve(pathToFileURL(target).href, context);
        } catch {
          throw originalError;
        }
      }
    },
  });
}
