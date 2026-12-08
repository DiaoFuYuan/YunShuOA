const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "..");
const sourceDir = path.join(rootDir, "static");
const targetDir = path.join(rootDir, "dist", "static");

// 这些目录只给后端服务端读取，不随前端产物发布到公网：
// captcha-bg 是滑动验证码底图，若可被任意下载则等于泄露题库。
const SERVER_ONLY_DIRS = new Set(["captcha-bg"]);

if (!fs.existsSync(sourceDir)) {
  process.exit(0);
}

fs.rmSync(targetDir, { force: true, recursive: true });
fs.mkdirSync(path.dirname(targetDir), { recursive: true });
fs.cpSync(sourceDir, targetDir, {
  force: true,
  recursive: true,
  filter: (src) => {
    const relative = path.relative(sourceDir, src);
    if (!relative) return true;
    const [top] = relative.split(path.sep);
    return !SERVER_ONLY_DIRS.has(top);
  },
});
