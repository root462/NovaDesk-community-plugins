import Foundation
import Darwin

@main struct CodexSettingsTransactionChecks {
    static func auth(_ user: String) throws -> Data {
        let claims: [String: Any] = ["email": "\(user)@example.invalid", "https://api.openai.com/auth": [
            "chatgpt_user_id": user, "user_id": user, "chatgpt_account_id": "workspace-\(user)"]]
        let payload = try JSONSerialization.data(withJSONObject: claims).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        let token = "header.\(payload).synthetic"
        return try JSONSerialization.data(withJSONObject: ["auth_mode": "chatgpt", "tokens": [
            "id_token": token, "access_token": token, "refresh_token": "synthetic-\(user)", "account_id": "workspace-\(user)"]])
    }
    static func setup(_ root: URL) throws -> (Data, Data, Data) {
        for name in ["native", "saved"] {
            try FileManager.default.createDirectory(at: root.appendingPathComponent(name), withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700])
        }
        let a = try auth("a"), b = try auth("b")
        let first = try CodexCredential(data: a), second = try CodexCredential(data: b)
        let state: [String: Any] = [
            "electron-account-renderer-state-v1": ["owner": first.rendererOwnerKey, "inactive": [second.rendererOwnerKey: [
                "atoms": ["chatgpt-sidebar-state-v2": "b-cloud", "composer-auto-context-enabled": false],
                "globals": ["local-projects": ["old-b-project"]]]]],
            "electron-persisted-atom-state": ["composer-auto-context-enabled": true, "chatgpt-sidebar-state-v2": "a-cloud"],
            "local-projects": ["project-a"], "selected-project": "project-a", "unrelated": ["preserve": true],
        ]
        let preferences = try JSONSerialization.data(withJSONObject: state, options: [.prettyPrinted, .sortedKeys])
        try a.write(to: root.appendingPathComponent("native/auth.json"))
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: root.appendingPathComponent("native/auth.json").path)
        let statePath = root.appendingPathComponent("native/.codex-global-state.json")
        try preferences.write(to: statePath)
        try FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: statePath.path)
        try Data("unchanged configuration".utf8).write(to: root.appendingPathComponent("native/config.toml"))
        try Data("unchanged conversations".utf8).write(to: root.appendingPathComponent("native/state_5.sqlite"))
        return (a, b, preferences)
    }
    static func owner(_ root: URL, a: Data, b: Data) throws -> CodexAccounts {
        let accounts = try CodexAccounts(file: AccountFile(root: root.appendingPathComponent("saved")))
        _ = try accounts.capture(a); _ = try accounts.capture(b)
        return accounts
    }
    static func sqlite(_ path: URL, _ statement: String, readOnly: Bool = false) throws -> String {
        let process = Process(), output = Pipe()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
        process.arguments = (readOnly ? ["-readonly"] : []) + ["-batch", "-init", "/dev/null", path.path, statement]
        process.standardOutput = output
        try process.run()
        let data = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        precondition(process.terminationStatus == 0, "Failed to run SQLite fixture statement")
        return String(decoding: data, as: UTF8.self)
    }

    static func runDatabase(_ root: URL, crash: Bool = false) throws {
        let (a, b, shadow) = try setup(root)
        let accounts = try owner(root, a: a, b: b)
        let first = try CodexCredential(data: a), second = try CodexCredential(data: b)
        let home = root.appendingPathComponent("native"), authFile = CodexAuthFile(root: home)
        let path = home.appendingPathComponent(".codex-global-state.sqlite")
        let source = "electron-owner-atoms:" + first.rendererOwnerKey
        let target = "electron-owner-atoms:" + second.rendererOwnerKey
        _ = try sqlite(path, """
            PRAGMA user_version=1;
            CREATE TABLE settings (
              scope TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
              PRIMARY KEY (scope, key)
            ) WITHOUT ROWID;
            INSERT INTO settings VALUES
              ('global', 'electron-renderer-content-owner', '"\(first.rendererOwnerKey)"'),
              ('global', 'electron-persisted-atom-state', '{}'),
              ('global', 'local-projects', '["shared-project"]'),
              ('global', 'selected-project', '"shared-fallback"'),
              ('global', 'electron-owner-value:selected-project:\(first.rendererOwnerKey)', '"project-a"'),
              ('global', 'electron-owner-value:selected-project:\(second.rendererOwnerKey)', '"old-b-project"'),
              ('global', '\(source)', '{}'),
              ('global', '\(target)', '{}'),
              ('atom', 'sidebar-collapsed-sections-v1', '["shared-sidebar"]'),
              ('\(source)', 'composer-auto-context-enabled', 'true'),
              ('\(source)', 'chatgpt-sidebar-state-v2', '"a-cloud"'),
              ('\(source)', 'composer-prompt-drafts-v2', '"private-a-draft"'),
              ('\(target)', 'composer-auto-context-enabled', 'false'),
              ('\(target)', 'chatgpt-sidebar-state-v2', '"b-cloud"'),
              ('\(target)', 'composer-prompt-drafts-v2', '"private-b-draft"');
            """)
        let dump = "SELECT scope, key, value FROM settings ORDER BY scope, key"
        let before = try sqlite(path, dump, readOnly: true)
        var refused = false
        do {
            try accounts.activate(id: second.id, authFile: authFile) {
                if !refused, try sqlite(path, dump, readOnly: true) != before {
                    if crash { kill(getpid(), SIGKILL); _exit(77) }
                    refused = true
                    throw CodexFailure.busy
                }
            }
            preconditionFailure("A writer appearing after the SQLite commit must stop the switch")
        } catch CodexFailure.busy {}
        let restored = try sqlite(path, dump, readOnly: true), originalAuth = try authFile.read()
        precondition(refused && restored == before && originalAuth == a, "Rollback lost SQLite preferences or authentication")

        try accounts.activate(id: second.id, authFile: authFile, ensureStopped: {})
        let active = try authFile.read()
        let selected = try sqlite(path, """
            SELECT value FROM settings
            WHERE scope = 'global' AND key = 'electron-owner-value:selected-project:\(second.rendererOwnerKey)'
            """, readOnly: true)
        let atoms = try sqlite(path, "SELECT key, value FROM settings WHERE scope='\(target)' ORDER BY key", readOnly: true)
        precondition(active == b && selected == "\"project-a\"\n")
        precondition(atoms == """
            chatgpt-sidebar-state-v2|"b-cloud"
            composer-auto-context-enabled|true
            composer-prompt-drafts-v2|"private-b-draft"
            sidebar-collapsed-sections-v1|["shared-sidebar"]

            """, "The target must retain account data and receive local preferences")
        try accounts.activate(id: first.id, authFile: authFile, ensureStopped: {})
        let switchedBack = try authFile.read()
        let sourceValues = try sqlite(path, "SELECT key, value FROM settings WHERE scope='\(source)' ORDER BY key", readOnly: true)
        let originalSource = before.split(separator: "\n").filter { $0.hasPrefix(source + "|") }
            .map { String($0.dropFirst(source.count + 1)) + "\n" }.joined()
        precondition(switchedBack == a && sourceValues == originalSource)
        let storedShadow = try Data(contentsOf: home.appendingPathComponent(".codex-global-state.json"))
        precondition(storedShadow == shadow, "The superseded JSON file must not be rewritten")
    }

    static func checkDatabaseRecovery(_ root: URL) throws {
        let child = Process()
        child.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
        child.arguments = ["--crash-sqlite", root.path]
        child.standardOutput = FileHandle.nullDevice; child.standardError = FileHandle.nullDevice
        try child.run(); child.waitUntilExit()
        precondition(child.terminationReason == .uncaughtSignal && child.terminationStatus == SIGKILL)
        let home = root.appendingPathComponent("native"), authFile = CodexAuthFile(root: home)
        let path = home.appendingPathComponent(".codex-global-state.sqlite")
        let accounts = try CodexAccounts(file: AccountFile(root: root.appendingPathComponent("saved")))
        let target = try CodexCredential(data: auth("b"))
        let oldAuth = try authFile.read()
        let readAtom = "SELECT value FROM settings WHERE scope='electron-owner-atoms:\(target.rendererOwnerKey)' AND key='composer-auto-context-enabled'"
        var recovered = false, refused = false
        do {
            try accounts.activate(id: target.id, authFile: authFile) {
                let atom = try sqlite(path, readAtom, readOnly: true)
                if atom == "false\n" { recovered = true }
                if atom == "true\n" && recovered && !refused {
                    refused = true
                    throw CodexFailure.busy
                }
            }
            preconditionFailure("Writer restart after SQLite recovery must stop the switch")
        } catch CodexFailure.busy {}
        let restored = try sqlite(path, readAtom, readOnly: true), restoredAuth = try authFile.read()
        precondition(recovered && refused && restored == "false\n" && restoredAuth == oldAuth)
    }

    static func run(_ root: URL) throws {
        let (a, b, original) = try setup(root)
        let accounts = try owner(root, a: a, b: b), target = try CodexCredential(data: b)
        let home = root.appendingPathComponent("native"), path = home.appendingPathComponent(".codex-global-state.json")
        var interrupted = false
        do {
            try accounts.activate(id: target.id, authFile: CodexAuthFile(root: home)) {
                if !interrupted, try Data(contentsOf: path) != original {
                    interrupted = true
                    throw CodexFailure.busy
                }
            }
            preconditionFailure("Writer restart was accepted")
        } catch CodexFailure.busy {}
        let restoredSettings = try Data(contentsOf: path), restoredAuth = try Data(contentsOf: home.appendingPathComponent("auth.json"))
        precondition(restoredSettings == original && restoredAuth == a, "Paired failure did not preserve the original environment")
        let database = home.appendingPathComponent(".codex-global-state.sqlite")
        let databaseBytes = Data("unsupported official settings database".utf8)
        try databaseBytes.write(to: database)
        do {
            try accounts.activate(id: target.id, authFile: CodexAuthFile(root: home), ensureStopped: {})
            preconditionFailure("An unsupported settings database was ignored")
        } catch CodexFailure.settingsUnavailable {}
        let refusedAuth = try Data(contentsOf: home.appendingPathComponent("auth.json"))
        let refusedSettings = try Data(contentsOf: path), refusedDatabase = try Data(contentsOf: database)
        precondition(refusedAuth == a && refusedSettings == original && refusedDatabase == databaseBytes,
            "Unsupported settings storage changed the account or preferences")
        try FileManager.default.removeItem(at: database)
        try accounts.activate(id: target.id, authFile: CodexAuthFile(root: home), ensureStopped: {})
        let applied = try JSONSerialization.jsonObject(with: Data(contentsOf: path)) as! [String: Any]
        let metadata = applied["electron-account-renderer-state-v1"] as! [String: Any]
        let inactive = metadata["inactive"] as! [String: Any], destination = inactive[target.rendererOwnerKey] as! [String: Any]
        let globals = destination["globals"] as! [String: Any], atoms = destination["atoms"] as! [String: Any]
        precondition(globals["local-projects"] as? [String] == ["project-a"], "Target would restore different local projects")
        precondition(atoms["composer-auto-context-enabled"] as? Bool == true)
        precondition(atoms["chatgpt-sidebar-state-v2"] as? String == "b-cloud", "Account cloud cache was transferred")
        let configuration = try Data(contentsOf: home.appendingPathComponent("config.toml"))
        let conversations = try Data(contentsOf: home.appendingPathComponent("state_5.sqlite"))
        precondition(configuration == Data("unchanged configuration".utf8) && conversations == Data("unchanged conversations".utf8))
        let mode = try FileManager.default.attributesOfItem(atPath: path.path)[.posixPermissions] as! NSNumber
        precondition(mode.intValue == 0o644, "Settings permissions changed")
        // Codex may stay closed across several switches; its renderer owner
        // still denotes A even though the current authentication has advanced.
        try accounts.activate(id: target.id, authFile: CodexAuthFile(root: home), ensureStopped: {})
        let first = try CodexCredential(data: a)
        try accounts.activate(id: first.id, authFile: CodexAuthFile(root: home), ensureStopped: {})
        try accounts.activate(id: target.id, authFile: CodexAuthFile(root: home), ensureStopped: {})
        let c = try auth("c"), third = try CodexCredential(data: c)
        _ = try accounts.capture(c)
        try accounts.activate(id: third.id, authFile: CodexAuthFile(root: home), ensureStopped: {})
        let finalAuth = try Data(contentsOf: home.appendingPathComponent("auth.json"))
        precondition(finalAuth == c, "Repeated stopped-client switches did not apply the selected account")
        let beforeForeign = try Data(contentsOf: path)
        var foreign = try JSONSerialization.jsonObject(with: beforeForeign) as! [String: Any]
        var foreignMetadata = foreign["electron-account-renderer-state-v1"] as! [String: Any]
        foreignMetadata["owner"] = String(repeating: "f", count: 64)
        foreign["electron-account-renderer-state-v1"] = foreignMetadata
        let foreignData = try JSONSerialization.data(withJSONObject: foreign, options: [.sortedKeys])
        try foreignData.write(to: path)
        do {
            try accounts.activate(id: target.id, authFile: CodexAuthFile(root: home), ensureStopped: {})
            preconditionFailure("An unknown renderer owner was accepted")
        } catch CodexFailure.settingsUnavailable {}
        let rejectedAuth = try Data(contentsOf: home.appendingPathComponent("auth.json")), rejectedSettings = try Data(contentsOf: path)
        precondition(rejectedAuth == c && rejectedSettings == foreignData)
        try beforeForeign.write(to: path)
        if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--projected-fixture" {
            let output = try JSONSerialization.data(withJSONObject: ["state": applied, "userId": "b", "accountId": "workspace-b"])
            try output.write(to: URL(fileURLWithPath: CommandLine.arguments[2]), options: .withoutOverwriting)
        }
    }
    static func main() throws {
        if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--crash-sqlite" {
            try runDatabase(URL(fileURLWithPath: CommandLine.arguments[2]), crash: true)
            preconditionFailure("SQLite crash boundary missing")
        }
        if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--crash" {
            let root = URL(fileURLWithPath: CommandLine.arguments[2])
            let (a, b, original) = try setup(root)
            let accounts = try owner(root, a: a, b: b), target = try CodexCredential(data: b)
            try accounts.activate(id: target.id, authFile: CodexAuthFile(root: root.appendingPathComponent("native"))) {
                if try Data(contentsOf: root.appendingPathComponent("native/.codex-global-state.json")) != original {
                    kill(getpid(), SIGKILL); _exit(77)
                }
            }
            preconditionFailure("Paired crash boundary missing")
        }
        let root = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent("loongpass-settings-transaction-\(UUID())")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? FileManager.default.removeItem(at: root) }
        try run(root)
        try runDatabase(root.appendingPathComponent("sqlite"))
        try checkDatabaseRecovery(root.appendingPathComponent("sqlite-recovery"))
        let crash = root.appendingPathComponent("crash")
        let child = Process()
        child.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
        child.arguments = ["--crash", crash.path]
        child.standardOutput = FileHandle.nullDevice; child.standardError = FileHandle.nullDevice
        try child.run(); child.waitUntilExit()
        precondition(child.terminationReason == .uncaughtSignal && child.terminationStatus == SIGKILL)
        let (_, _, original) = try setup(root.appendingPathComponent("reference"))
        let home = crash.appendingPathComponent("native"), settings = home.appendingPathComponent(".codex-global-state.json")
        let beforeAuth = try Data(contentsOf: home.appendingPathComponent("auth.json"))
        let accounts = try CodexAccounts(file: AccountFile(root: crash.appendingPathComponent("saved")))
        let target = try CodexCredential(data: auth("b"))
        var sawRestored = false, interrupted = false
        do {
            try accounts.activate(id: target.id, authFile: CodexAuthFile(root: home)) {
                let data = try Data(contentsOf: settings)
                if data == original { sawRestored = true }
                if sawRestored, !interrupted, data != original {
                    interrupted = true; throw CodexFailure.busy
                }
            }
            preconditionFailure("Recovery refused-writer boundary missing")
        } catch CodexFailure.busy {}
        let restored = try Data(contentsOf: settings), preservedAuth = try Data(contentsOf: home.appendingPathComponent("auth.json"))
        precondition(sawRestored && restored == original && preservedAuth == beforeAuth, "Interrupted paired switch did not recover exact source settings")
        print("PASS paired authentication/local-settings activation, exact refusal rollback, target local environment and account cache isolation")
    }
}
