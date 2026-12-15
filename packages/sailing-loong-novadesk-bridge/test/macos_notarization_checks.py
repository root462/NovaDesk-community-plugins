"""Check distribution ZIP handling with a synthetic notary response."""
import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tool"))
import notarize_macos as package


@unittest.skipUnless(sys.platform == "darwin", "ditto preserves macOS bundle metadata")
class NotarizationChecks(unittest.TestCase):
    def package_fixture(self, root, status):
        app = root / "LoongPass.app"
        app.mkdir()
        (app / "Contents").mkdir()
        (app / "Contents/Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": "com.sailingloong.loongpass"}))
        (app / "payload").write_bytes(b"original")
        output = root / "release.zip"
        output.write_bytes(b"previous distribution")
        real_run = subprocess.run

        def run(command, **kwargs):
            if command[:3] == ["xcrun", "stapler", "staple"]:
                (Path(command[-1]) / "ticket").write_bytes(b"stapled")
                return
            return real_run(command, **kwargs)

        with patch("build_macos_release.verify_app"), patch.object(package, "sign_app"), \
                patch.object(package.subprocess, "run", side_effect=run), \
                patch.object(package.subprocess, "check_output", side_effect=[
                    b'{"id":"example"}', json.dumps({"id": "example", "status": status}).encode()
                ]), patch.object(package, "verify_notarized_archive") as verify:
            if status == "Accepted":
                package.notarize(app, output, "EXAMPLETEA", "-", "fixture", None)
                verify.assert_called_once()
            else:
                with self.assertRaisesRegex(SystemExit, "Invalid"):
                    package.notarize(app, output, "EXAMPLETEA", "-", "fixture", None)
                verify.assert_not_called()
        self.assertFalse((app / "ticket").exists())
        self.assertEqual(list(root.glob(".loongpass-notary-*")), [])
        return output

    def test_rejected_submission_preserves_previous_distribution(self):
        with tempfile.TemporaryDirectory() as scratch:
            output = self.package_fixture(Path(scratch), "Invalid")
            self.assertEqual(output.read_bytes(), b"previous distribution")

    def test_final_archive_contains_the_stapled_bundle(self):
        with tempfile.TemporaryDirectory() as scratch:
            output = self.package_fixture(Path(scratch), "Accepted")
            with zipfile.ZipFile(output) as archive:
                self.assertEqual(archive.read("LoongPass.app/ticket"), b"stapled")
                self.assertEqual(archive.read("LoongPass.app/payload"), b"original")

    def test_ci_signer_can_find_the_imported_chain_and_team_identity(self):
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch)
            previous = "/existing/login keychain-db"
            fingerprint = "A" * 40
            search = root / "search"
            search.write_text(f'"{previous}"\n')
            security = root / "security"
            security.write_text("""#!/bin/bash
case "$1" in
  list-keychains)
    if [[ "$4" == "-s" ]]; then shift 4; printf '"%s"\\n' "$@" > "$RUNNER_TEMP/search"
    else cat "$RUNNER_TEMP/search"; fi ;;
  find-identity) printf ' 1) %s "Developer ID Application: Fixture (EXAMPLETEA)"\\n' "$FIXTURE_FINGERPRINT" ;;
esac
""")
            security.chmod(0o700)
            (root / "xcrun").symlink_to("/usr/bin/true")
            (root / "tool").mkdir()
            (root / "tool/notarize_macos.py").write_text("""
import json, os, shlex, sys
from pathlib import Path
root = Path(os.environ['RUNNER_TEMP'])
args = sys.argv[1:]
values = {k: args[args.index(k) + 1] for k in ('--keychain', '--identity') if k in args}
values['search'] = shlex.split((root / 'search').read_text())
(root / 'observed').write_text(json.dumps(values))
""")
            env = dict(os.environ, PATH=str(root) + os.pathsep + os.environ["PATH"],
                       RUNNER_TEMP=scratch, MACOS_DEVELOPER_TEAM_ID="EXAMPLETEA",
                       MACOS_CERTIFICATE_P12_BASE64="YQ==", MACOS_CERTIFICATE_PASSWORD="fixture",
                       NOTARY_KEY_P8_BASE64="YQ==", NOTARY_KEY_ID="fixture", NOTARY_ISSUER_ID="fixture",
                       FIXTURE_FINGERPRINT=fingerprint)
            script = Path(package.__file__).with_name("notarize_macos_ci.sh")
            subprocess.run(["bash", script, "input.app", "output.zip"], cwd=root, env=env, check=True)
            observed = json.loads((root / "observed").read_text())
            self.assertIn(observed["--keychain"], observed["search"])
            self.assertIn(previous, observed["search"])
            self.assertEqual(observed["--identity"], fingerprint)


if __name__ == "__main__":
    unittest.main()
