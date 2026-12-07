import Foundation

/// dsh Remote methods whose name differs between the harness versions the
/// apps support (0.2.2-rc.5, the deployed one, and 0.2.3 on upstream master):
/// each entry lists the current method first and the older one after it, and
/// `RPCClient.callFirst` calls the first one the harness serves.
///
/// Methods gone from both versions are not listed here; their callers use the
/// replacement directly (`subagents/interruptByUser`, `schedule/edit`).
enum RemoteCompat {
    struct Variant: Equatable, Sendable {
        var method: String
        var args: JSONValue
    }

    /// The deployment model catalog: `models/catalog` since 0.2.3 (upstream
    /// "move deployment model discovery into the models remote"),
    /// `session/modelCatalog` before. Same answer `{default, routableProviders, groups, failures}`.
    static let modelCatalog: [Variant] = [
        Variant(method: "models/catalog", args: [:]),
        Variant(method: "session/modelCatalog", args: [:]),
    ]

    /// One page of a Session's history: `session/events`, with the deprecated
    /// `session/page` alias (same request and answer) for harnesses without it.
    static func sessionEvents(_ request: JSONValue) -> [Variant] {
        [Variant(method: "session/events", args: ["request": request]),
         Variant(method: "session/page", args: ["request": request])]
    }
}
