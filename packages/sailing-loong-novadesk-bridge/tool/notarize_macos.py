#!/usr/bin/env python3
"""Produce a notarized, stapled ZIP from the universal macOS release build."""
import argparse
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile


def verify_product(app):
    config = Path(__file__).resolve().parents[1] / "macos/Runner/Configs/AppInfo.xcconfig"
    setting = re.search(r"^PRODUCT_BUNDLE_IDENTIFIER\s*=\s*([\w.-]+)$", config.read_text(), re.MULTILINE)
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    if not setting or app.name != "LoongPass.app" or info.get("CFBundleIdentifier") != setting[1]:
        raise ValueError("The bundle does not match the LoongPass product identifier")


def sign_app(app, identity, keychain, requirement):
    frameworks = app / "Contents/Frameworks"
    sparkle = frameworks / "Sparkle.framework/Versions/Current"
    # Sparkle's nested helpers have their own entitlements. Sign them before
    # sealing the framework, then seal the main application last.
    targets = [
        (sparkle / "XPCServices/Downloader.xpc", ["--preserve-metadata=entitlements"]),
        (sparkle / "XPCServices/Installer.xpc", []),
        (sparkle / "Autoupdate", []),
        (sparkle / "Updater.app", []),
        *((framework, []) for framework in sorted(frameworks.glob("*.framework"))),
        (app, ["--entitlements", Path(__file__).resolve().parents[1] / "macos/Runner/Release.entitlements"]),
    ]
    for target, options in targets:
        subprocess.run(["codesign", "--force", "--sign", identity, *keychain, "--options", "runtime",
                        "--timestamp", *options, target], check=True)
        subprocess.run(["codesign", "--verify", "--strict", "--all-architectures",
                        "-R=" + requirement, target], check=True)


def zip_app(app, output):
    subprocess.run(["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", app, output], check=True)


def developer_id_requirement(team_id):
    if not re.fullmatch(r"[A-Z0-9]{10}", team_id):
        raise ValueError("Expected a ten-character Apple Developer Team ID")
    # Apple Developer ID Application leaf certificate, issued to our team.
    return ('anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
            f' and certificate leaf[subject.OU] = "{team_id}"')


def verify_notarized_archive(archive, team_id):
    requirement = developer_id_requirement(team_id)
    with tempfile.TemporaryDirectory(prefix="loongpass-gatekeeper-") as unpacked:
        subprocess.run(["ditto", "-x", "-k", archive, unpacked], check=True)
        delivered = Path(unpacked) / "LoongPass.app"
        verify_product(delivered)
        subprocess.run(["codesign", "--verify", "--deep", "--strict", "--all-architectures",
                        "-R=" + requirement, delivered], check=True)
        subprocess.run(["xcrun", "stapler", "validate", delivered], check=True)
        subprocess.run(["spctl", "--assess", "--type", "execute", "--verbose=4", delivered], check=True)


def notarize(app, archive, team_id, identity, profile, keychain):
    from build_macos_release import verify_app

    requirement = developer_id_requirement(team_id)
    keychain_arg = ["--keychain", keychain] if keychain else []
    notary_args = ["--keychain-profile", profile, *keychain_arg]
    verify_product(app)
    verify_app(app)
    archive.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=archive.parent, prefix=".loongpass-notary-") as scratch:
        work = Path(scratch)
        staged = work / app.name
        subprocess.run(["ditto", app, staged], check=True)
        sign_app(staged, identity, keychain_arg, requirement)
        verify_app(staged)
        submission = work / "submission.zip"
        zip_app(staged, submission)
        submitted = subprocess.check_output(["xcrun", "notarytool", "submit", submission, *notary_args,
                                             "--output-format", "json"])
        submission_id = json.loads(submitted)["id"]
        print("Apple notarization submission:", submission_id, flush=True)
        report = json.loads(subprocess.check_output(["xcrun", "notarytool", "wait", submission_id,
                                                     *notary_args, "--output-format", "json"]))
        if report.get("status") != "Accepted":
            raise SystemExit(f"Apple notarization {submission_id}: {report.get('status')}")
        subprocess.run(["xcrun", "stapler", "staple", staged], check=True)
        distribution = work / "distribution.zip"
        zip_app(staged, distribution)

        verify_notarized_archive(distribution, team_id)
        os.replace(distribution, archive)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--team-id", required=True)
    parser.add_argument("--identity", default="Developer ID Application",
                        help="Signing certificate name or SHA-1 fingerprint")
    parser.add_argument("--keychain-profile", required=True, help="Validated notarytool credential profile")
    parser.add_argument("--keychain", type=Path, help="Keychain containing the signing identity and notary profile")
    args = parser.parse_args()
    notarize(args.app.resolve(strict=True), args.archive.resolve(), args.team_id, args.identity,
             args.keychain_profile, args.keychain)


if __name__ == "__main__":
    main()
