"""Check the unsigned build and local packaging with a throwaway, non-routable identity."""
import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import plistlib
import struct
import tempfile
import zipfile

spec = importlib.util.spec_from_file_location('build', 'scripts/build.py')
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


def check():
    contents = build.APP / 'Contents'
    assert {f.relative_to(contents).as_posix() for f in contents.rglob('*') if f.is_file()} == set(build.ASSETS)
    pl = plistlib.loads((contents / 'Info.plist').read_bytes())
    assert pl['CFBundleShortVersionString'] == '3.1.0' and pl['CFBundleVersion'] == '310'
    assert pl['CFBundleIdentifier'] == 'com.figmalink.personal'
    assert pl['LSMinimumSystemVersion'] == '12.0' and not pl['LSUIElement']
    assert pl['NSPrincipalClass'] == 'NSApplication'
    for name in build.FILES:
        assert (contents / 'Resources/Plugin' / name).read_bytes() == (build.PLUGIN / name).read_bytes()
    assert (contents / 'Resources/LinkStatus.png').read_bytes().startswith(b'\x89PNG')
    assert (build.PLUGIN / 'ui.html').read_bytes().count(b'__LOCAL_LINK_SECRET__') == 1
    assert b'flDesign(' in (build.PLUGIN / 'code.js').read_bytes()
    exe = contents / 'MacOS' / pl['CFBundleExecutable']
    assert exe.stat().st_mode & 0o100
    data = exe.read_bytes()
    assert struct.unpack_from('>II', data) == (0xcafebabe, 2)
    for i, (arch, cpu) in enumerate([('amd64', 0x1000007), ('arm64', 0x100000c)]):
        c, _, off, size, align = struct.unpack_from('>5I', data, 8 + 20 * i)
        assert c == cpu and len(data) >= off + size and off % (2 ** align) == 0
        segment = data[off:off + size]
        assert segment == (build.OUT / ('darwin-' + arch)).read_bytes()
        assert struct.unpack_from('<II', segment) == (0xfeedfacf, cpu)
        assert struct.unpack_from('<I', segment, 12)[0] == 2
        for term in [b'personal-url.json', b'Window.js', b'BEGIN PRIVATE KEY', str(build.ROOT).encode()]:
            assert term not in segment, (arch, term)
        for term in [b'WKWebView', b'NSApplication', b'NSWindow', b'NSStatusBar',
                     b'loadHTMLString:baseURL:', b'addScriptMessageHandler:name:', b'flReceive',
                     b'__FL_DESKTOP__', b"connect-src 'none'", b'applicationShouldHandleReopen:hasVisibleWindows:']:
            assert term in segment, (arch, term)
        print('PASS', arch, 'macOS executable and embedded window')
    assert (build.OUT / 'linux-amd64').read_bytes()[:4] == b'\x7fELF'
    with tempfile.TemporaryDirectory(prefix='fl-package-') as temp:
        profile = Path(temp) / 'sample.json'
        output = Path(temp) / 'test.zip'
        profile.write_bytes(Path('config/profile.example.json').read_bytes())
        try:
            build.profile_data(profile)
        except SystemExit:
            pass
        else:
            raise AssertionError('empty profile accepted')

        def fake(label):
            return base64.urlsafe_b64encode(hashlib.sha256(label).digest()).decode().rstrip('=')

        # Shape validation only. No service is opened or contacted.
        address = '.'.join(map(str, (10, 0, 0, 1))) + ':40000'
        cfg = dict(Addr=address, Pin=fake(b'test-relay'), Device=fake(b'test-device'))
        profile.write_text(json.dumps(cfg))
        build.archive(output, build.profile_data(profile))
        prefix = build.APP.name + '/Contents/'
        with zipfile.ZipFile(output) as z:
            assert z.testzip() is None
            assert len(z.namelist()) == len(set(z.namelist())) == len(build.ASSETS) + 2
            assert json.loads(z.read(prefix + 'Resources/profile.json')) == cfg
            assert z.getinfo(prefix + 'MacOS/FigmaLink').external_attr >> 16 & 0o100
            assert z.read(prefix + 'MacOS/FigmaLink') == data
            assert b'](' not in z.read('User-Guide.md')
        assert not (contents / 'Resources/profile.json').exists()
    print('PASS Linux build, placeholder rejection and temporary test ZIP')


if __name__ == '__main__':
    check()
