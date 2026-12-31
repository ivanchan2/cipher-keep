"""CipherKeep 測試：只需要 Python 3 與 Chrome / Edge，不需安裝任何套件。

    python tests/run.py                  執行全部檢查與測試
    python tests/run.py sync import      只執行指定的瀏覽器測試
    python tests/run.py --base <commit>  指定快取版本檢查的比較基準（預設 origin/main）

瀏覽器使用獨立的暫存設定檔，不會碰到使用者的真實資料。
"""
import argparse
import http.server
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TESTS = ROOT / 'tests'
SUITES = ['basic', 'reorder', 'sync', 'backup', 'import', 'sw']
TIMEOUT_SECONDS = 180

# 已知尚未定義的色階（tailwind.config.js 沒有 brand-300 / brand-400），補上後請移除
KNOWN_MISSING_CLASSES = {
    'text-brand-300', 'text-brand-400', 'hover:text-brand-300', 'hover:text-brand-400', 'active:text-brand-400',
}
# 只作為標記或由 Font Awesome 提供，不需要出現在樣式檔
UNSTYLED_CLASSES = re.compile(r'^(dark|category-tab|fa[srb]?|fa-.+)$')


def read(name):
    return (ROOT / name).read_text(encoding='utf-8')


def git(*args):
    result = subprocess.run(['git', *args], cwd=ROOT, capture_output=True, encoding='utf-8')
    return result.stdout if result.returncode == 0 else None


# ---------- 靜態檢查 ----------

def core_assets():
    block = re.search(r'const CORE_ASSETS = \[(.*?)\];', read('sw.js'), re.S).group(1)
    return [path for path in re.findall(r"'\./([^']*)'", block) if path]


def cache_version(source):
    match = re.search(r'^const CACHE_NAME = (.+);', source, re.M)
    return match.group(1) if match else None


def check_assets_exist():
    missing = [path for path in core_assets() if not (ROOT / path).is_file()]
    return not missing, f'sw.js 列出的檔案不存在：{missing}'


def check_cache_version(base):
    """被快取的檔案有變更時，CACHE_NAME 必須不同。"""
    if git('rev-parse', '--verify', '--quiet', f'{base}^{{commit}}') is None:
        return None, f'找不到比較基準 {base}'
    changed = git('diff', '--name-only', base, '--', *core_assets())
    if changed is None:
        return False, '無法取得變更清單'
    if not changed.strip():
        return True, ''
    bumped = cache_version(git('show', f'{base}:sw.js') or '') != cache_version(read('sw.js'))
    return bumped, f'{", ".join(changed.split())} 有變更，但 sw.js 的 CACHE_NAME 沒有遞增'


def check_tailwind():
    """index.html 使用的 class 都要有對應樣式，否則就是忘了重新產生 tailwind.css。"""
    html = read('index.html')
    # 去掉 CSS 跳脫字元後取出選擇器中的 class
    css = read('tailwind.css').replace('\\', '') + re.search(r'<style>(.*?)</style>', html, re.S).group(1)
    used = set()
    for value in re.findall(r'class(?:Name)?\s*=\s*"([^"]*)"', html) + re.findall(r'className\s*=\s*`([^`]*)`', html):
        # 樣板字串中的 ${條件 ? 'a' : 'b'}：取出引號內的 class
        used.update(' '.join(re.findall(r"[?:]\s*'([^']*)'", value)).split())
        used.update(re.sub(r'\$\{.*?\}', ' ', value).split())
    missing = sorted(
        name for name in used - KNOWN_MISSING_CLASSES
        if not UNSTYLED_CLASSES.match(name) and not re.search(r'\.' + re.escape(name) + r'(?![\w-])', css)
    )
    return not missing, f'tailwind.css 缺少樣式，請重新產生：{missing}'


# ---------- 瀏覽器測試 ----------

class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, body, content_type, status=200):
        try:
            self.send_response(status)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(body)
        except ConnectionError:
            self.close_connection = True  # 瀏覽器中止下載（例如 Service Worker 放棄安裝），屬正常情況

    def do_POST(self):
        state = self.server.state
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        action = self.path.rsplit('/', 1)[-1]
        if action == 'offline':
            state['offline'] = True
        elif action in ('new-version', 'new-version-broken'):
            state.update(old_sw=False, offline=False, broken=action.endswith('broken'))
        self.send(b'', 'text/plain')
        if action == 'report':
            state['results'] = json.loads(body)
            state['done'].set()

    def do_GET(self):
        state = self.server.state
        path = self.path.split('?')[0]
        if state['offline']:
            self.close_connection = True  # 不回應就斷線，模擬離線
            return
        if path == '/__test__.html':
            page = ('<!DOCTYPE html><meta charset="utf-8"><body><script src="/tests/helpers.js"></script>'
                    f'<script src="/tests/suites/{state["suite"]}.js"></script>')
            return self.send(page.encode(), 'text/html; charset=utf-8')

        path = path.lstrip('/') or 'index.html'
        file = (ROOT / path).resolve()
        if ROOT not in file.parents or not file.is_file() or (state['broken'] and path == 'index.html'):
            return self.send(b'not found', 'text/plain', 503 if state['broken'] else 404)
        types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css',
                 '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png'}
        body = file.read_bytes()
        if path == 'index.html' and state['suite'] != 'sw':
            text = body.decode('utf-8')
            # 測試需要 eval 讀取 App 內部狀態；其餘 CSP 維持不變。Service Worker 由 sw 測試單獨驗證
            body = replace_once(replace_once(text, "script-src 'self'", "script-src 'self' 'unsafe-eval'"),
                                "'serviceWorker' in navigator", 'false').encode()
        elif path == 'sw.js' and state['old_sw']:
            source = body.decode('utf-8')
            body = replace_once(source, cache_version(source), "'cipherkeep-offline-cache-v0-test'").encode()
        self.send(body, types.get(file.suffix, 'application/octet-stream'))


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise RuntimeError(f'測試設定需要更新：找不到唯一的 {old!r}')
    return text.replace(old, new)


def find_browser():
    candidates = [os.environ.get('BROWSER_PATH')]
    candidates += [shutil.which(name) for name in
                   ('google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge')]
    for base in (os.environ.get('PROGRAMFILES'), os.environ.get('PROGRAMFILES(X86)'), os.environ.get('LOCALAPPDATA')):
        if base:
            candidates += [rf'{base}\Google\Chrome\Application\chrome.exe', rf'{base}\Microsoft\Edge\Application\msedge.exe']
    candidates += ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
                   '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
    return next((path for path in candidates if path and os.path.isfile(path)), None)


def stop(process):
    if os.name == 'nt':
        subprocess.run(['taskkill', '/T', '/F', '/PID', str(process.pid)], capture_output=True)
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    process.wait()


def run_suite(browser, suite):
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    server.state = {'suite': suite, 'offline': False, 'broken': False, 'old_sw': suite == 'sw',
                    'results': None, 'done': threading.Event()}
    threading.Thread(target=server.serve_forever, daemon=True).start()
    profile = tempfile.mkdtemp(prefix='cipherkeep-test-')
    command = [browser, '--headless=new', '--disable-gpu', '--no-first-run', f'--user-data-dir={profile}']
    if os.environ.get('CI'):
        command.append('--no-sandbox')  # CI 容器通常不允許 Chrome 沙箱
    process = subprocess.Popen(command + [f'http://127.0.0.1:{server.server_port}/__test__.html'],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=os.name != 'nt')
    try:
        server.state['done'].wait(TIMEOUT_SECONDS)
    finally:
        stop(process)
        server.shutdown()
        server.server_close()
        shutil.rmtree(profile, ignore_errors=True)
    return server.state['results']


def main():
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8', line_buffering=True)
    parser = argparse.ArgumentParser(description='CipherKeep 測試')
    parser.add_argument('suites', nargs='*', metavar='suite', help=f'要執行的瀏覽器測試：{", ".join(SUITES)}（預設全部）')
    parser.add_argument('--base', default='origin/main', help='快取版本檢查的比較基準')
    args = parser.parse_args()
    unknown = set(args.suites) - set(SUITES)
    if unknown:
        parser.error(f'沒有這個測試：{", ".join(unknown)}')

    failures = 0

    def report(name, ok, detail=''):
        nonlocal failures
        failures += ok is False
        label = {True: '通過', False: '失敗', None: '略過'}[ok]
        print(f'  [{label}] {name}' + (f' — {detail}' if not ok and detail else ''))

    if not args.suites:
        print('靜態檢查')
        report('快取清單的檔案都存在', *check_assets_exist())
        report('CACHE_NAME 已遞增', *check_cache_version(args.base))
        report('tailwind.css 包含所有 class', *check_tailwind())

    browser = find_browser()
    if not browser:
        print('找不到 Chrome 或 Edge，可用環境變數 BROWSER_PATH 指定路徑')
        return 1
    for suite in args.suites or SUITES:
        print(f'瀏覽器測試：{suite}')
        results = run_suite(browser, suite)
        if not results:
            report('在時限內完成', False, f'{TIMEOUT_SECONDS} 秒內沒有回報結果')
            continue
        for result in results:
            report(result['name'], result['ok'], json.dumps(result.get('detail'), ensure_ascii=False))

    print(f'\n{failures} 項失敗' if failures else '\n全部通過')
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
