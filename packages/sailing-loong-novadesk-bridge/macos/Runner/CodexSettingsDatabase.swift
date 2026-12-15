import Darwin
import Foundation
import SQLite3

/// Codex's current renderer stores globals and individual atoms as JSON values
/// in one settings table. Keep the patch small so journal recovery never
/// replaces the database or touches other accounts' rows.
struct CodexSettingsDatabase {
    private typealias Keys = CodexLocalSettings.Keys
    private let path: String
    private let identity: String
    private let validateRoot: () throws -> Void

    struct Change: Codable {
        let scope: String
        let key: String
        let before: String?
        let after: String?
    }

    struct Patch: Codable {
        let database: String
        let owner: String?
        let target: String
        let changes: [Change]
    }

    static func existing(in directory: String, validateRoot: @escaping () throws -> Void) throws -> Self? {
        try validateRoot()
        let path = directory + "/" + CodexLocalSettings.databaseFileName
        guard let identity = try fileIdentity(path) else { return nil }
        return Self(path: path, identity: identity, validateRoot: validateRoot)
    }

    func seed(target: String, knownOwners: Set<String>, prepare: (Patch) throws -> Void) throws -> Patch {
        try transact { db in
            guard try db.scalar("SELECT 1 FROM settings WHERE scope='global' AND key GLOB ? LIMIT 1",
                [Keys.rendererPrefix + "*"]) == nil else {
                throw CodexFailure.settingsUnavailable
            }
            let rawOwner = try db.value(in: "global", key: Keys.contentOwner)
            var changes: [Change] = []
            if let rawOwner {
                guard let owner = try? JSONSerialization.jsonObject(with: Data(rawOwner.utf8), options: .fragmentsAllowed) as? String,
                      owner == Keys.signedOut || knownOwners.contains(owner) else {
                    throw CodexFailure.settingsUnavailable
                }
                if owner != target {
                    changes = try plan(db, from: owner, to: target)
                }
            }
            let patch = Patch(database: identity, owner: rawOwner, target: target, changes: changes)
            try prepare(patch)
            try db.write(changes, restoring: false)
            return patch
        }
    }

    private func plan(_ db: Connection, from owner: String, to target: String) throws -> [Change] {
        let scope = Keys.ownerAtoms + target
        let globalKeys = Set(Keys.contentGlobals.flatMap {
            [$0, Keys.contentGlobal($0, owner: owner), Keys.contentGlobal($0, owner: target)]
        } + [scope])
        let globals = try db.values(in: "global", including: globalKeys.contains)
        let existing = try db.values(in: scope, including: Keys.isContentLocalAtom)
        let result = try CodexLocalSettings.contentAtoms(
            source: db.values(in: Keys.ownerAtoms + owner, including: Keys.isContentLocalAtom),
            shared: db.values(in: "atom", including: Keys.isContentLocalAtom), target: existing)
        var nextGlobals = globals
        CodexLocalSettings.transferContentGlobals(&nextGlobals, from: owner, to: target)
        // Codex maintains a global marker even though the atom values live in a separate scope.
        if globals[scope] == nil && !result.isEmpty { nextGlobals[scope] = "{}" }
        return Self.diff(scope: "global", before: globals, after: nextGlobals)
            + Self.diff(scope: scope, before: existing, after: result)
    }

    private static func diff(scope: String, before: [String: String], after: [String: String]) -> [Change] {
        Set(before.keys).union(after.keys).sorted().compactMap { key in
            guard before[key] != after[key] else { return nil }
            return Change(scope: scope, key: key, before: before[key], after: after[key])
        }
    }

    // A failed authentication write may undo only an exact copy of our committed rows.
    func reconcile(_ patch: Patch, keep: Bool, ensureStopped: () throws -> Void) throws {
        let scope = Keys.ownerAtoms + patch.target
        let globals = Set(Keys.contentGlobals.map { Keys.contentGlobal($0, owner: patch.target) } + [scope])
        guard patch.database == identity, patch.target.utf8.count == 64,
              patch.target.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              patch.changes.allSatisfy({
                  ($0.scope == "global" && globals.contains($0.key)) ||
                      ($0.scope == scope && Keys.isContentLocalAtom($0.key))
              }) else { throw CodexFailure.recoveryConflict }
        try transact { db in
            guard try db.value(in: "global", key: Keys.contentOwner) == patch.owner else {
                throw CodexFailure.recoveryConflict
            }
            let current = try patch.changes.map { try db.value(in: $0.scope, key: $0.key) }
            if !keep && current == patch.changes.map(\.before) { return }
            guard current == patch.changes.map(\.after) else { throw CodexFailure.recoveryConflict }
            if !keep {
                try ensureStopped()
                try db.write(patch.changes, restoring: true)
            }
        }
    }

    private static func fileIdentity(_ path: String) throws -> String? {
        var info = stat()
        if lstat(path, &info) != 0 {
            if errno == ENOENT { return nil }
            throw CodexFailure.settingsUnavailable
        }
        guard info.st_mode & S_IFMT == S_IFREG, info.st_uid == geteuid(), info.st_nlink == 1,
              info.st_mode & 0o022 == 0 else { throw CodexFailure.settingsUnavailable }
        return "\(info.st_dev):\(info.st_ino)"
    }

    private func validateFiles() throws {
        try validateRoot()
        guard try Self.fileIdentity(path) == identity else { throw CodexFailure.sourceChanged }
        for suffix in ["-journal", "-wal", "-shm"] { _ = try Self.fileIdentity(path + suffix) }
    }

    private func transact<Value>(_ action: (Connection) throws -> Value) throws -> Value {
        try validateFiles()
        // Foundation can keep system aliases such as /var; SQLite's no-follow
        // flag requires the physical path even for these aliases.
        guard let physicalPath = realpath(path, nil) else { throw CodexFailure.settingsUnavailable }
        defer { free(physicalPath) }
        guard try Self.fileIdentity(String(cString: physicalPath)) == identity else { throw CodexFailure.sourceChanged }
        var pointer: OpaquePointer?
        let result = sqlite3_open_v2(physicalPath, &pointer, SQLITE_OPEN_READWRITE | SQLITE_OPEN_NOFOLLOW, nil)
        defer { sqlite3_close(pointer) }
        guard result == SQLITE_OK, let pointer else { throw CodexFailure.settingsUnavailable }
        let db = Connection(handle: pointer)
        try db.run("PRAGMA trusted_schema=OFF")
        try db.run("PRAGMA synchronous=EXTRA")
        try db.run("BEGIN IMMEDIATE")
        guard try db.scalar("PRAGMA user_version") == "1",
              try db.scalar("PRAGMA journal_mode") == "delete",
              try db.scalar("SELECT sql FROM sqlite_schema WHERE type='table' AND name='settings'")?
                .filter({ !$0.isWhitespace }).lowercased() ==
                "createtablesettings(scopetextnotnull,keytextnotnull,valuetextnotnull,primarykey(scope,key))withoutrowid",
              try db.scalar("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND tbl_name='settings' LIMIT 1") == nil else {
            throw CodexFailure.settingsUnavailable
        }
        let value = try action(db)
        try validateFiles()
        try db.run("COMMIT")
        return value
    }

    private struct Connection {
        let handle: OpaquePointer

        func values(in scope: String, including: (String) -> Bool) throws -> [String: String] {
            var values: [String: String] = [:]
            try run("SELECT key, value FROM settings WHERE scope=?", [scope]) { row in
                let key = try Self.text(row, column: 0)
                if including(key) {
                    let value = try Self.text(row, column: 1)
                    guard value.utf8.count <= CodexLocalSettings.maximumBytes,
                          (try? JSONSerialization.jsonObject(with: Data(value.utf8), options: .fragmentsAllowed)) != nil else {
                        throw CodexFailure.settingsUnavailable
                    }
                    values[key] = value
                }
            }
            return values
        }

        func value(in scope: String, key: String) throws -> String? {
            try scalar("SELECT value FROM settings WHERE scope=? AND key=?", [scope, key])
        }

        func scalar(_ sql: String, _ args: [String] = []) throws -> String? {
            var value: String?
            try run(sql, args) { value = try Self.text($0, column: 0) }
            return value
        }

        func write(_ changes: [Change], restoring: Bool) throws {
            for row in changes {
                if let value = restoring ? row.before : row.after {
                    try run("INSERT INTO settings VALUES (?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value=excluded.value",
                        [row.scope, row.key, value])
                } else {
                    try run("DELETE FROM settings WHERE scope=? AND key=?", [row.scope, row.key])
                }
            }
        }

        private static func text(_ row: OpaquePointer, column: Int32) throws -> String {
            guard let text = sqlite3_column_text(row, column),
                  let value = String(bytes: UnsafeBufferPointer(start: text, count: Int(sqlite3_column_bytes(row, column))),
                      encoding: .utf8), !value.utf8.contains(0) else { throw CodexFailure.settingsUnavailable }
            return value
        }

        func run(_ sql: String, _ args: [String] = [], read: (OpaquePointer) throws -> Void = { _ in }) throws {
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            try check(sqlite3_prepare_v2(handle, sql, -1, &statement, nil), expected: SQLITE_OK)
            guard let statement else { throw CodexFailure.settingsUnavailable }
            let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
            for (index, value) in args.enumerated() {
                try check(sqlite3_bind_text(statement, Int32(index + 1), value, -1, transient), expected: SQLITE_OK)
            }
            var status = sqlite3_step(statement)
            while status == SQLITE_ROW {
                try read(statement)
                status = sqlite3_step(statement)
            }
            try check(status, expected: SQLITE_DONE)
        }

        private func check(_ code: Int32, expected: Int32) throws {
            if code == SQLITE_BUSY || code == SQLITE_LOCKED { throw CodexFailure.busy }
            guard code == expected else { throw CodexFailure.settingsUnavailable }
        }
    }
}
