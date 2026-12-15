#!/usr/bin/env python3
"""Exercise changing field values and roles through the macOS accessibility bridge."""
import argparse
import asyncio
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile

from build_macos_release import build_lock
from macos_flutter import BASE, SOURCE, digest, macos_flutter

ROOT = Path(__file__).resolve().parents[1]
FIELDS = ('calendar', 'selectable', 'readOnly', 'disabled', 'disabledSemantics')
FIXTURE_INPUTS = frozenset({
    'pubspec.yaml',
    'pubspec.lock',
    'lib/select_field_semantics.dart',
    'tool/check_macos_select_semantics.py',
    'tool/select_semantics_smoke.dart',
    'tool/read_only_field_smoke.dart',
    'tool/macos_flutter.py',
    'tool/flutter_macos_semantics.patch',
    'tool/verify_flutter.py',
    'tool/build_macos_release.py',
    '.github/workflows/macos-beta.yml',
})


def inputs_changed_since(root, base_rev):
    """Return whether any fixture input changed since base_rev; fail safe on git errors."""
    if not base_rev or set(base_rev) == {'0'}:
        return True
    result = subprocess.run(
        ['git', 'diff', '--name-only', base_rev, 'HEAD'],
        cwd=root, capture_output=True, text=True, timeout=30, check=False,
    )
    if result.returncode != 0:
        return True
    changed = {line.strip() for line in result.stdout.splitlines() if line.strip()}
    return bool(changed & FIXTURE_INPUTS)


def combined_failures(result):
    """Validate output from a single-process run covering selector and all fields."""
    failures = []
    if 'Invalid engine handle' in result.stderr:
        failures.append(f'Invalid engine handle:\n{result.stderr}')
    if 'Failed to update ui::AXTree' in result.stderr:
        failures.append(f'AXTree update failure:\n{result.stderr}')
    if result.returncode != 0:
        failures.append(f'exit {result.returncode}: {result.stdout}\n{result.stderr}')
    if 'NATIVE_SELECTOR_SMOKE_PASS' not in result.stdout:
        failures.append(f'Missing NATIVE_SELECTOR_SMOKE_PASS:\n{result.stdout}\n{result.stderr}')
    if result.stdout.count('NATIVE_TEXT_FIELD_FRAME_AND_ROLE') != 2:
        failures.append(f'Expected 2 NATIVE_TEXT_FIELD_FRAME_AND_ROLE lines:\n{result.stdout}')
    missing = [field for field in FIELDS if f'NATIVE_FIELD_PASS {field}' not in result.stdout]
    if missing:
        failures.append(f'Missing native field passes {missing}:\n{result.stdout}\n{result.stderr}')
    return failures


def _kill_process_tree(process):
    if process.returncode is not None:
        return
    if os.name == 'posix':
        try:
            os.killpg(process.pid, signal.SIGKILL)
            return
        except ProcessLookupError:
            return
        except PermissionError:
            pass
    try:
        process.kill()
    except ProcessLookupError:
        pass


async def run_fixture(command, *, env=None, idle_timeout=90, total_timeout=300, stderr_grace=5):
    """Allow a cold launch and bound both per-transition waits and total runtime."""
    process = await asyncio.create_subprocess_exec(
        *command, env=env,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        start_new_session=(os.name == 'posix'),
    )
    err_chunks = []

    async def drain_stderr():
        while True:
            chunk = await process.stderr.read(4096)
            if not chunk:
                break
            err_chunks.append(chunk)

    errors = asyncio.create_task(drain_stderr())
    clock = asyncio.get_running_loop().time
    start = clock()
    overall_deadline = start + total_timeout
    idle_deadline = start + idle_timeout
    states = set()
    output = []

    def remaining():
        return min(idle_deadline, overall_deadline) - clock()

    async def collect_stderr():
        try:
            await asyncio.wait_for(errors, stderr_grace)
        except asyncio.TimeoutError:
            errors.cancel()
            try:
                await errors
            except asyncio.CancelledError:
                pass
        return b''.join(err_chunks)

    try:
        while True:
            line = await asyncio.wait_for(process.stdout.readline(), remaining())
            if not line:
                break
            output.append(line)
            message = line.decode(errors='replace')
            print(message, end='', flush=True)
            state = message.strip()
            if state.startswith('Checking ') and state not in states:
                states.add(state)
                idle_deadline = clock() + idle_timeout
        await asyncio.wait_for(process.wait(), remaining())
    except asyncio.TimeoutError:
        _kill_process_tree(process)
        try:
            await asyncio.wait_for(process.wait(), stderr_grace)
        except asyncio.TimeoutError:
            pass
        stderr_bytes = await collect_stderr()
        limit = total_timeout if clock() >= overall_deadline else idle_timeout
        raise subprocess.TimeoutExpired(
            command, limit, output=b''.join(output), stderr=stderr_bytes) from None
    stderr_bytes = await collect_stderr()
    return subprocess.CompletedProcess(command, process.returncode,
                                      b''.join(output).decode(errors='replace'),
                                      stderr_bytes.decode(errors='replace'))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--legacy', action='store_true', help='Confirm the original SDK crash')
    parser.add_argument('--changed-since', metavar='REV',
                        help='Skip unless fixture inputs changed between REV and HEAD')
    args = parser.parse_args()
    if sys.platform != 'darwin':
        parser.error('This check requires the macOS embedder')
    if args.changed_since and not args.legacy and not inputs_changed_since(ROOT, args.changed_since):
        print(f'Skipping native macOS field accessibility check: no fixture inputs changed since {args.changed_since}',
              flush=True)
        return
    if args.legacy:
        flutter = shutil.which(os.environ.get('FLUTTER_BIN') or 'flutter')
        if not flutter or digest(Path(flutter).resolve().parents[1] / SOURCE) != BASE:
            parser.error('--legacy requires FLUTTER_BIN to point to the unmodified pinned Flutter SDK')
    else:
        flutter = str(macos_flutter())
    environment = dict(os.environ, PUB_HOSTED_URL='https://pub.dev')
    lock = (ROOT / 'pubspec.lock').read_text()

    def version(package):
        block = re.search(r'(?ms)^  ' + re.escape(package) + r':\n(.*?)(?=^  \S|\Z)', lock)[1]
        return re.search(r'(?m)^    version: "([^"]+)"', block)[1]

    with build_lock(ROOT), tempfile.TemporaryDirectory(prefix='loongpass-select-semantics-') as scratch:
        fixture = Path(scratch) / 'select_smoke'
        subprocess.run([flutter, '--suppress-analytics', 'create', '--empty', '--platforms=macos', '--no-pub',
                        '--org', 'com.sailingloong.smoke', '--project-name', 'select_smoke',
                        str(fixture)], env=environment, timeout=120, check=True)
        (fixture / 'pubspec.yaml').write_text(
            "name: select_smoke\npublish_to: none\nversion: 1.0.0+1\nenvironment:\n"
            "  sdk: '>=3.14.0 <4.0.0'\ndependencies:\n  flutter:\n    sdk: flutter\n"
            f"  forui: {version('forui')}\n  material_ui: {version('material_ui')}\n"
            "flutter:\n  uses-material-design: true\n")
        shutil.copy2(ROOT / 'pubspec.lock', fixture / 'pubspec.lock')
        shutil.copy2(ROOT / 'lib/select_field_semantics.dart', fixture / 'lib/select_field_semantics.dart')
        shutil.copy2(ROOT / 'tool/read_only_field_smoke.dart', fixture / 'lib/read_only_field_smoke.dart')
        source = (ROOT / 'tool/select_semantics_smoke.dart').read_text()
        source = source.replace("'../lib/select_field_semantics.dart'", "'select_field_semantics.dart'")
        (fixture / 'lib/main.dart').write_text(source)
        window = fixture / 'macos/Runner/MainFlutterWindow.swift'
        native = window.read_text()
        needle = 'RegisterGeneratedPlugins(registry: flutterViewController)'
        assert native.count(needle) == 1, 'Unsupported Flutter fixture template'
        # Test-only: force the pinned embedder's bridge without changing OS accessibility settings.
        native = native.replace(needle, needle + """
    let probe = FlutterMethodChannel(name: "loongpass.test/accessibility",
                                     binaryMessenger: flutterViewController.engine.binaryMessenger)
    probe.setMethodCallHandler { [weak flutterViewController] call, result in
      if call.method == "terminate" {
        result(nil)
        DispatchQueue.main.async { NSApp.terminate(nil) }
        return
      }
      guard let view = flutterViewController?.view else { result(0); return }
      // AppKit materializes Flutter's native editable fields when an AX client
      // accesses their parents. Exercise the same public traversal first.
      var roles = Set<String>()
      var values = [String: [String]]()
      var field = [String: Any]()
      var seen = Set<ObjectIdentifier>()
      func visit(_ node: NSObject) {
        guard seen.insert(ObjectIdentifier(node)).inserted else { return }
        let role = NSSelectorFromString("accessibilityRole")
        if node.responds(to: role), let value = node.perform(role)?.takeUnretainedValue() as? String {
          roles.insert(value)
          let axValue = NSSelectorFromString("accessibilityValue")
          if node.responds(to: axValue),
             let text = node.perform(axValue)?.takeUnretainedValue() as? String {
            values[value, default: []].append(text)
            if text == call.arguments as? String, let ax = node as? NSAccessibilityProtocol {
              field["enabled"] = ax.isAccessibilityEnabled()
              if ax.accessibilitySelectedTextRange().length > 0 {
                field["selection"] = ax.accessibilitySelectedText()
              }
            }
          }
        }
        let selector = NSSelectorFromString("accessibilityChildren")
        if node.responds(to: selector),
           let children = node.perform(selector)?.takeUnretainedValue() as? [NSObject] {
          for child in children { visit(child) }
        }
      }
      visit(view)
      for child in view.subviews { visit(child) }
      func fields(_ node: NSView) -> [NSTextField] {
        (node as? NSTextField).map { [$0] } ?? node.subviews.flatMap(fields)
      }
      let sizedFields = fields(view).filter { !$0.frame.isEmpty }.count
      result(["roles": roles.sorted(), "sizedFields": sizedFields, "values": values, "field": field,
              "active": NSApp.isActive, "keyWindow": view.window?.isKeyWindow ?? false])
    }
    DispatchQueue.main.async {
      self.makeKeyAndOrderFront(nil)
      if #available(macOS 14.0, *) { NSApp.activate() }
      flutterViewController.engine.setValue(true, forKey: "semanticsEnabled")
    }""")
        window.write_text(native)
        subprocess.run([flutter, '--suppress-analytics', 'pub', 'get', '--offline'],
                       cwd=fixture, env=environment, timeout=120, check=True)
        subprocess.run([flutter, '--suppress-analytics', 'build', 'macos', '--release', '--no-pub',
                        '--dart-define=LEGACY_SELECTOR=' + str(args.legacy).lower()],
                       cwd=fixture, env=environment, timeout=900, check=True)
        executable = fixture / 'build/macos/Build/Products/Release/select_smoke.app/Contents/MacOS/select_smoke'
        if not args.legacy:
            try:
                result = asyncio.run(run_fixture(
                    [str(executable)],
                    env=dict(environment, LOONGPASS_TEST_FIELDS=','.join(FIELDS)),
                ))
            except subprocess.TimeoutExpired as error:
                output = (error.stdout or b'') + (error.stderr or b'')
                raise SystemExit(
                    f'Native accessibility fixture timed out after {error.timeout}s:\n'
                    + output.decode(errors='replace'))
            failures = combined_failures(result)
            if failures:
                raise SystemExit('\n'.join(failures))
            print('Native selectors, search field frames and accessibility roles passed')
            return

        result = asyncio.run(run_fixture([str(executable)], env=environment))
        assert 'Invalid engine handle' not in result.stderr, result.stderr
        assert result.returncode != 0 and 'startEditing' in result.stderr, result.stderr
        print('Confirmed original startEditing crash with native semantics')
        failures = []
        for field in FIELDS:
            print(f'Checking native {field}', flush=True)
            try:
                check = asyncio.run(run_fixture([str(executable)],
                                    env=dict(environment, LOONGPASS_TEST_FIELD=field)))
            except subprocess.TimeoutExpired as error:
                output = (error.stdout or b'') + (error.stderr or b'')
                failures.append(f'{field} made no progress for {error.timeout}s:\n{output.decode(errors="replace")}')
                continue
            passed = check.returncode != 0 and 'AXPlatformNodeCocoa startEditing' in check.stderr
            if not passed:
                failures.append(f'{field} (exit {check.returncode}): {check.stdout}\n{check.stderr}')
            else:
                print(f'Confirmed original {field} crash')
        if failures:
            raise SystemExit('\n'.join(failures))


if __name__ == '__main__':
    main()
