import Foundation
import FlutterMacOS

/// Keep each revision check and durable write in one serial transaction.
enum AccountDocumentBridge {
    private static let io = DispatchQueue(label: "com.sailingloong.loongpass.account-documents", qos: .userInitiated)

    static func handle(call: FlutterMethodCall, result: @escaping FlutterResult) -> Bool {
        guard ["readAccountDocument", "writeAccountDocument", "privateAccountDirectory"].contains(call.method) else { return false }
        io.async {
            let response: Any
            do { response = try transact(call) }
            catch { response = FlutterError(code: "storage_unavailable", message: nil, details: nil) }
            DispatchQueue.main.async { result(response) }
        }
        return true
    }

    private static func transact(_ call: FlutterMethodCall) throws -> [String: Any] {
        guard let args = call.arguments as? [String: Any],
              let scope = args["scope"] as? String,
              AccountFile.documentScopes.contains(scope) else { throw AccountFile.Failure.unavailable }
        let file = try AccountFile.named(scope)
        if call.method == "privateAccountDirectory" { return ["path": file.root.path] }
        let current = try file.read(name: "accounts.json") ?? ["revision": 0, "payload": "{}"]
        guard let revision = current["revision"] as? Int, revision >= 0,
              let payload = current["payload"] as? String else { throw AccountFile.Failure.unavailable }
        if call.method == "readAccountDocument" { return ["revision": revision, "payload": payload] }
        guard let expected = args["expectedRevision"] as? Int, expected == revision,
              revision < Int.max - 1,
              let next = args["payload"] as? String, let bytes = next.data(using: .utf8),
              bytes.count <= 4 * 1024 * 1024,
              (try JSONSerialization.jsonObject(with: bytes)) is [String: Any] else { throw AccountFile.Failure.unavailable }
        try file.write(["revision": revision + 1, "payload": next], name: "accounts.json")
        return ["revision": revision + 1]
    }
}
