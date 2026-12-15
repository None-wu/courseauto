// 打包客户版:一个 exe,双击即用(内置安装向导 + 两个脚本 + 网页 AI 中转)
// 用法:node tools/pack.mjs [--no-zip] [--keep]
//   产物:dist/courseauto-vX.Y.Z.exe + dist/README-vX.Y.Z.txt (+ dist/courseauto-vX.Y.Z-win64.zip)
//   命名与 GitHub Release 资产名保持一致,本地文件名 = 线上资产名,不用再映射改名
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const DIST = path.join(ROOT, 'dist');

const argv = process.argv.slice(2);
const NO_ZIP = argv.includes('--no-zip');
const KEEP = argv.includes('--keep');

const meta = readFileSync(path.join(ROOT, 'src', '00-meta.txt'), 'utf8');
const VERSION = (meta.match(/@version\s+(\S+)/) || [, '0.0.0'])[1];
const SCRIPT = path.join(ROOT, 'userscripts', 'courseauto.user.js');
const BRIDGE = path.join(ROOT, 'userscripts', 'courseauto-webai-bridge.user.js');
const SETUP = path.join(ROOT, 'local', 'pages', 'setup.html');
const CONSOLE = path.join(ROOT, 'local', 'pages', 'console.html');

function step(n, msg) { console.log(`\n[${n}/4] ${msg}`); }

// ---- 1. 先构建最新脚本,保证 exe 里带的是当前版本 ----
step(1, '构建油猴脚本(内核 + 适配器)');
execSync(`node "${path.join(ROOT, 'tools', 'build.mjs')}"`, { stdio: 'inherit' });

const scriptCode = readFileSync(SCRIPT, 'utf8');
const bridgeCode = readFileSync(BRIDGE, 'utf8');
const setupHtml = readFileSync(SETUP, 'utf8');
const consoleHtml = readFileSync(CONSOLE, 'utf8');
const sv = (scriptCode.match(/@version\s+(\S+)/) || [, VERSION])[1];
const bv = (bridgeCode.match(/@version\s+(\S+)/) || [, '?'])[1];
console.log(`   脚本 ${sv} / 桥 ${bv} / 安装页 ${(setupHtml.length / 1024).toFixed(1)} KB`);

// ---- 2. 把三个资源内联成 JS 模块(bun 编译时一起打进 exe,运行时不再依赖磁盘) ----
step(2, '内联资源 → build/assets.gen.mjs');
mkdirSync(BUILD, { recursive: true });
const assetsModule =
  '// 自动生成,勿手改:tools/pack.mjs\n' +
  'export const ASSETS = {\n' +
  `  script: ${JSON.stringify(scriptCode)},\n` +
  `  bridge: ${JSON.stringify(bridgeCode)},\n` +
  `  setup: ${JSON.stringify(setupHtml)},\n` +
  `  console: ${JSON.stringify(consoleHtml)}\n` +
  '};\n';
writeFileSync(path.join(BUILD, 'assets.gen.mjs'), assetsModule, 'utf8');
console.log(`   ${(assetsModule.length / 1024).toFixed(0)} KB`);

// 打包前先做一次语法/导入自检(用 node 跑内核,避免 exe 编出来才发现错)
execSync(`node --check "${path.join(ROOT, 'local', 'core.mjs')}"`, { stdio: 'inherit' });

// ---- 3. 编译单文件 exe ----
step(3, 'bun 编译单文件 exe');
let bun = null;
const bunCandidates = [
  process.env.BUN,
  path.join(process.env.APPDATA || '', 'npm', 'node_modules', 'bun', 'bin', 'bun.exe'),
  path.join(process.env.USERPROFILE || '', '.bun', 'bin', 'bun.exe'),
  'bun'
].filter(Boolean);
for (const cmd of bunCandidates) {
  try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); bun = cmd; break; } catch { /* 试下一个 */ }
}
if (!bun) {
  // npm 装的 bun 只有 sh 包装脚本时,退回 shell 调用
  try { execSync('bun --version', { stdio: 'ignore' }); bun = 'bun'; } catch { /* ignore */ }
}
if (!bun) {
  console.error('   ✗ 没找到 bun。安装:https://bun.sh   (或 npm i -g bun)');
  process.exit(1);
}
mkdirSync(DIST, { recursive: true });
const exeName = `courseauto-v${sv}.exe`;
const exePath = path.join(DIST, exeName);
if (existsSync(exePath)) rmSync(exePath);

// 客户版默认"无控制台":双击不弹黑色窗口,启动信息由前端 /console 页承载。
// 需要调试旧形态(带命令行窗口)时加 --console 重新打包。
const HIDE_CONSOLE = !argv.includes('--console');
const wv = sv.split('.').concat(['0', '0']).slice(0, 3).join('.');
const buildArgs = [
  'build', '--compile',
  path.join(ROOT, 'local', 'app.mjs'),
  '--outfile', exePath,
  '--windows-title=刷课助手',
  '--windows-description=刷课助手 - 安装向导与答题中转',
  '--windows-publisher=None-wu',
  `--windows-version=${wv}`
];
if (HIDE_CONSOLE) buildArgs.push('--windows-hide-console');
execFileSync(bun, buildArgs, { stdio: 'inherit', cwd: ROOT });

/* bun 1.3.x 的 --windows-hide-console 实测不生效(产物仍是 CUI 子系统 3,双击照旧弹黑窗),
   这里直接改 PE 可选头的 Subsystem 字段(等同 editbin /subsystem:windows),
   改为 2(WINDOWS_GUI)后双击才真正不带命令行窗口。 */
function patchSubsystem(file) {
  const buf = readFileSync(file);
  const optOff = buf.readInt32LE(0x3c) + 4 + 20;
  const magic = buf.readUInt16LE(optOff);
  if (magic !== 0x20b && magic !== 0x10b) throw new Error(`不是有效 PE(magic=0x${magic.toString(16)})`);
  const off = optOff + 0x44;
  const before = buf.readUInt16LE(off);
  if (before === 2) return 2;
  buf.writeUInt16LE(2, off);
  writeFileSync(file, buf);
  return before;
}

if (HIDE_CONSOLE) {
  try {
    const before = patchSubsystem(exePath);
    console.log(`   形态: 无窗口(GUI 子系统 ${before} → 2,双击不出黑窗)`);
  } catch (e) {
    console.log(`   ! 无窗口化失败(不影响运行,仍会带黑窗):${e.message}`);
  }
} else {
  console.log('   形态: 带命令行窗口(调试, -console)');
}
console.log(`   版本信息: 产品名 刷课助手 / 文件版本 ${wv}`);

const mb = (statSync(exePath).size / 1024 / 1024).toFixed(0);
console.log(`   ✓ ${exeName}  (${mb} MB)`);

// ---- 4. 使用说明 + 压缩包(微信/邮件发大文件时用) ----
step(4, '生成使用说明');
const guide = `刷课助手 v${sv}  使用说明
================================================

【这是什么】
一个自动刷课 / 自动答题的浏览器脚本(学习通、智慧树、雨课堂)。
本程序是它的"安装向导 + 本地小服务":负责把脚本装进你的浏览器,
并在脚本调用 AI 答题时代为转发请求。不需要安装 Node/Python,双击本文件即可。

【三步上手】
1) 双击 ${exeName}
   直接弹出浏览器打开安装向导页,不会再出现黑色命令行窗口。
   启动信息(端口、版本、更新状态、AI 中转计数、运行日志)全部在向导页顶栏的
   「运行状态」里,对应地址 http://127.0.0.1:8790/console
   ⚠ 程序在后台常驻:关掉网页不会退出;要退出请到「运行状态」页点「退出程序」
     (已装好的脚本不受影响,只是网页 AI 答题中转会断开)。

2) 按向导装油猴(Tampermonkey)扩展
   - Chrome / Edge 用户:点向导第 1 步的商店链接安装扩展
   - 已经装过 Tampermonkey / 脚本猫 / Violentmonkey 的话,这步会显示"已检测到",直接下一步

3) 回向导点"安装「刷课助手」",在油猴弹出的页面里点"安装"
   可选:再点"安装「网页 AI 桥」"(用网页版 AI 答网页题时才需要)

4) 点向导第 4 步的网站入口,直接进课程页
   学习通 / 智慧树 / 雨课堂 三个按钮,点哪个进哪个。
   进课程页后右下角会出现"刷课助手"面板:
   - 首次使用:面板 ⚙ → 勾「网页 AI 答题」→ 点「打开并连接网页 AI」,并在弹出的网页里登录
   - 然后点"开始"

【关于自动检测更新】
每次双击启动,程序会自动去 GitHub 查最新版本:
- 有新版本:向导页顶部出现一条「发现新版本 vX」横幅,「运行状态」页也会同步显示,
  点「下载」直接下到本机(失败会提示改用浏览器打开 Release 页面),点「跳过此版本」则不再提示这一版
- 已是最新:静默,不打扰
- 连不上 GitHub(校园网/代理/证书拦截):会明确提示"无法检测更新",不影响任何已有功能;
  需要更新时可用浏览器打开 https://github.com/None-wu/courseauto/releases/latest 手动下载

【自动答题必须走网页版 AI(免 Key)】
- 面板 ⚙ 勾「网页 AI 答题」,中转地址保持 http://127.0.0.1:8790
- 另开一个标签页登录 DeepSeek / 豆包 / Kimi 等,并打开一个新对话
- 保持本程序窗口和那个 AI 标签页都开着,脚本会自动把题目送过去、把答案取回来

【版本更新】
- 「运行状态」页有「版本更新」区块,能直连 GitHub 时会显示检测到的版本
- 点「下载新版本」→「安装并重启」:程序自己备份旧版、覆盖为新版并重启,不用手动删旧 exe
- 重启时页面会短暂打不开,几秒后新版自己重新打开;极少数要等十几秒(系统还没放掉旧端口)
- 连不上 GitHub 时:手动开 Release 页面下载 exe,双击运行新版即可(同名覆盖)

【常见问题】
Q: 启动后提示"无法检测更新"?
A: 本机连不上 GitHub。程序已对证书拦截做了宽松重试,仍失败说明网络层挡住(校园网/运营商/代理),
   不影响刷课与答题;要更新就手动开 Release 页面下载 exe 覆盖。

Q: 双击后没看到任何窗口?
A: 客户版是无窗口程序,启动后直接弹浏览器;没弹出就手动打开 http://127.0.0.1:8790/setup
   想看运行状态和日志:http://127.0.0.1:8790/console

Q: 不想每次都自动弹浏览器?
A: 向导页「打开方式」里选「不自动打开」,之后每次启动会弹一条提示框告知地址;
   也可以用 --no-open 参数启动(只起服务,不弹浏览器)。

Q: 提示"端口被占用"?
A: 说明已经有一个本程序在跑,直接用浏览器里打开的向导页即可;不是问题
   (端口被占时程序会自动换下一个端口,具体端口见「运行状态」页)。

Q: Windows 提示"已保护你的电脑"(蓝色窗口)?
A: 点"更多信息 → 仍要运行"。这是个人打包程序的常规提示,不是病毒。

Q: 向导里没检测到我装的油猴?
A: 检测靠读扩展目录,个别浏览器(改过安装路径/绿色版)读不到属正常。
   只要扩展确实装了,直接点"安装「刷课助手」"也能装。

Q: 脚本装好了但不答题?
A: 学习通改版会导致选择器失配。面板会提示"自检失败"并把页面结构自动采集到
   本机("数据"目录),把这个文件发回给作者即可快速适配。

【风险提示】
学习通平台声明会用 AI 监控"刷课"行为,并可能通报所在高校。
请自行评估风险,保持默认的拟人化设置(原速、随机延迟、每日上限),不要为了快而关闭。
本程序仅供个人学习辅助与技术研究,使用产生的一切后果由使用者自负。

版本:v${sv}    脚本:v${sv}    网页 AI 桥:v${bv}
`;
const guidePath = path.join(DIST, `README-v${sv}.txt`);
writeFileSync(guidePath, utf8Bom(guide), 'utf8');

if (!NO_ZIP) {
  const zipName = `courseauto-v${sv}-win64.zip`;
  const zipPath = path.join(DIST, zipName);
  if (existsSync(zipPath)) rmSync(zipPath);
  try {
    // 用系统自带的 Compress-Archive(Windows)/ zip(其他平台),避免引入依赖
    if (process.platform === 'win32') {
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `Compress-Archive -LiteralPath '${exePath}','${guidePath}' -DestinationPath '${zipPath}' -Force`],
        { stdio: 'inherit' });
    } else {
      execFileSync('zip', ['-j', zipPath, exePath, guidePath], { stdio: 'inherit' });
    }
    const zmb = (statSync(zipPath).size / 1024 / 1024).toFixed(0);
    console.log(`   ✓ ${zipName}  (${zmb} MB)`);
  } catch (e) {
    console.log(`   ! 压缩失败(不影响 exe):${e.message}`);
  }
}

if (!KEEP) {
  // 中间产物(内联资源)不必留:下次打包会重新生成
  rmSync(path.join(BUILD, 'assets.gen.mjs'), { force: true });
}

console.log(`\n完成 → ${DIST}`);
console.log(`   ${exeName}${existsSync(path.join(DIST, `courseauto-v${sv}-win64.zip`)) ? ` + courseauto-v${sv}-win64.zip` : ''} + README-v${sv}.txt`);
console.log('   直接把这个 exe(或压缩包)发给客户,双击即可运行。\n');

function utf8Bom(s) { return '\ufeff' + s; }   // 记事本打开中文不乱码
