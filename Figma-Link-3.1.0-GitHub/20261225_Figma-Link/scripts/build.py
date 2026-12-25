"""Build the public templates or a local-only Figma Link 3.1 Mac archive."""
import argparse
import base64
import ipaddress
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import struct
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PERSONAL = ROOT / 'bridge/personal'
PLUGIN = ROOT / 'plugin'
OUT = ROOT / 'build/personal'
APP = OUT / 'Figma Link 3.app'
VERSION = '3.1.0'
BUILD = '310'
FILES = ['manifest.json', 'code.js', 'ui.html']
ASSETS = ['Info.plist', 'MacOS/FigmaLink', 'Resources/FigmaLink.icns',
          'Resources/LinkStatus.png'] + ['Resources/Plugin/' + n for n in FILES]


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def read(path):
    return path.read_text(encoding='utf-8')


def update(target, content, check):
    data = content.encode('utf-8')
    if target.is_file() and target.read_bytes() == data:
        return
    require(not check, f'{target.relative_to(ROOT)} 需要更新，请执行 python3 scripts/build.py --plugin-only')
    target.write_bytes(data)


def generate(check):
    def combine(names):
        return '\n'.join(read(PERSONAL / 'ui' / n) for n in names.split())

    css = combine('base.css desktop.css files.css tasks.css')
    js = combine('icons.js files.js tasks.js ui.js')
    html = ('<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            f'<title>Figma Link {VERSION}</title><style>{css}</style><body>'
            '<div id="app"></div><div id="layer"></div><div id="toast" hidden role="status"></div>'
            '<div id="down" hidden>与本机助手连接中断，请重新打开 Figma Link 3。</div>'
            f'<script>{js}</script></body></html>')
    update(PERSONAL / 'index.html', html, check)

    manifest = json.loads(read(PLUGIN / 'manifest.json'))
    require(manifest['name'] == 'Figma Link ' + VERSION and
            manifest['main'] == 'code.js' and manifest['ui'] == 'ui.html' and
            manifest['networkAccess'] == {'allowedDomains': ['none'],
                                          'devAllowedDomains': ['http://localhost:17453']},
            '请核对 3.1.0 插件名称、入口和本机端口')
    # The personal edition requires explicit nodes and never infers a target from selection.
    engine = re.sub(r'^function docInfo.*\n', '', read(PLUGIN / 'engine.js'), flags=re.M)
    legacy = ("const a=figma.currentPage.selection\n if(allowPage&&!a.length)return figma.currentPage\n"
              " check(a.length===1,'请选择一个画板或提供节点 ID');return a[0]")
    require(engine.count(legacy) == 1, '请检查共享引擎的选区逻辑')
    engine = engine.replace(legacy, "throw Error('请指定画板 ID')")
    require('figma.currentPage.selection' not in engine, '共享引擎仍在读取选区')
    sources = [read(PERSONAL / 'plugin' / n) for n in ('import.js', 'window.js', 'main.js')]
    update(PLUGIN / 'code.js', '\n'.join([engine] + sources), check)
    ui = read(PERSONAL / 'plugin/ui.html')
    require(ui.count('__LOCAL_LINK_SECRET__') == 1, '必须使用原始插件模板')
    update(PLUGIN / 'ui.html', ui, check)
    for script in [PLUGIN / 'code.js', *(PERSONAL / 'ui').glob('*.js')]:
        subprocess.run(['node', '--check', script], check=True)
    print('OK Figma Link', VERSION, 'plugin / embedded UI', flush=True)


def profile_data(path):
    path = path.expanduser().resolve()
    require(not path.is_relative_to(ROOT) and path.is_file(), '请使用仓库外的已登记设备配置')
    try:
        cfg = json.loads(read(path))
        if not isinstance(cfg, dict) or set(cfg) != {'Addr', 'Pin', 'Device'}:
            raise ValueError
        host, port = cfg['Addr'].split(':')
        addr = ipaddress.IPv4Address(host)
        nets = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']
        if not any(addr in ipaddress.ip_network(net) for net in nets):
            raise ValueError
        if not re.fullmatch('[0-9]{4,5}', port) or not 1024 <= int(port) <= 65535:
            raise ValueError
        for name in ('Pin', 'Device'):
            value = cfg[name]
            if not re.fullmatch('[A-Za-z0-9_-]{43}', value):
                raise ValueError
            if base64.urlsafe_b64encode(base64.urlsafe_b64decode(value + '=')).decode() != value + '=':
                raise ValueError
    except (ValueError, OSError, TypeError, AttributeError):
        raise SystemExit('设备配置无效，请核对 Addr、Pin、Device。空模板不能用于配对。') from None
    return json.dumps(cfg).encode()


def compile_for(system, cpu):
    dest = OUT / f'{system}-{cpu}'
    env = dict(os.environ, GOPROXY='off', GOTOOLCHAIN='local', CGO_ENABLED='0',
               GOARCH=cpu, GOOS=system, GOWORK='off')
    subprocess.run(['go', 'build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w',
                    '-o', dest, '.'], cwd=ROOT / 'bridge', env=env, check=True)
    return dest


def build():
    folder = APP / 'Contents'
    res = folder / 'Resources'
    require(not (res / 'profile.json').exists(), '构建目录存在私有配置，请使用干净的源码目录')
    (res / 'Plugin').mkdir(parents=True, exist_ok=True)
    (folder / 'MacOS').mkdir(exist_ok=True)
    for name in FILES:
        shutil.copyfile(PLUGIN / name, res / 'Plugin' / name)
    shutil.copyfile(ROOT / 'app/icon-64.png', res / 'LinkStatus.png')
    shutil.copyfile(ROOT / 'app/FigmaLink.icns', res / 'FigmaLink.icns')
    info = dict(CFBundleName='Figma Link 3', CFBundleDisplayName='Figma Link 3',
                CFBundleExecutable='FigmaLink', CFBundleIdentifier='com.figmalink.personal',
                CFBundleShortVersionString=VERSION, CFBundleVersion=BUILD, CFBundlePackageType='APPL',
                CFBundleIconFile='FigmaLink.icns', LSMinimumSystemVersion='12.0', LSUIElement=False,
                NSPrincipalClass='NSApplication', NSHighResolutionCapable=True,
                NSLocalNetworkUsageDescription='连接本机 Figma 插件与已授权的开发机。')
    (folder / 'Info.plist').write_bytes(plistlib.dumps(info))
    compile_for('linux', 'amd64')
    data = bytearray(struct.pack('>II', 0xcafebabe, 2) + bytes(40))
    for i, cpu in enumerate(['amd64', 'arm64']):
        binary = compile_for('darwin', cpu).read_bytes()
        magic, arch, sub = struct.unpack_from('<III', binary)
        require(magic == 0xfeedfacf and arch == [0x1000007, 0x100000c][i], 'Mach-O 类型异常')
        start = (len(data) + 16383) // 16384 * 16384
        data.extend(bytes(start - len(data)))
        struct.pack_into('>IIIII', data, 8 + i * 20, arch, sub, start, len(binary), 14)
        data.extend(binary)
    exe = folder / 'MacOS/FigmaLink'
    exe.write_bytes(data)
    exe.chmod(0o755)
    print('OK Linux amd64 / macOS amd64 + arm64')


def archive(output, profile):
    output = output.expanduser().resolve()
    require(not output.is_relative_to(ROOT) and output.suffix == '.zip', '个人 ZIP 必须输出到仓库之外')
    require(not output.exists(), '目标文件已存在，请使用新文件名')
    prefix = APP.name + '/Contents/'
    with zipfile.ZipFile(output, 'x', zipfile.ZIP_DEFLATED) as package:
        for name in ASSETS:
            package.write(APP / 'Contents' / name, prefix + name)
        package.writestr(prefix + 'Resources/profile.json', profile)
        guide = read(ROOT / 'docs/user-guide.md')
        # Keep the offline copy self-contained when separated from repository docs.
        guide = re.sub(r'^\[项目首页\].*?\n|^!\[.*?\]\(images/.*?\)\n', '', guide, flags=re.M)
        guide = re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', guide)
        package.writestr('User-Guide.md', guide.encode('utf-8'))
    with zipfile.ZipFile(output) as package:
        require(package.testzip() is None, 'ZIP 检查失败')
    print('已生成登记设备专用 ZIP，请勿上传或转发。')


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--plugin-only', action='store_true', help='生成插件模板和嵌入界面，不编译 Go')
    mode.add_argument('--check', action='store_true', help='检查生成文件，无写入')
    mode.add_argument('--profile', type=Path, help='仓库外的已登记设备配置')
    parser.add_argument('--output', type=Path, help='仓库外的个人 ZIP 新路径，配合 --profile')
    args = parser.parse_args()
    if bool(args.output) != bool(args.profile):
        parser.error('--profile 与 --output 必须同时使用')
    profile = profile_data(args.profile) if args.profile else None
    generate(args.check)
    if not args.plugin_only and not args.check:
        build()
        if profile:
            archive(args.output, profile)
        else:
            print('已生成无设备配置的校验构建，仅用于测试。')


if __name__ == '__main__':
    main()
