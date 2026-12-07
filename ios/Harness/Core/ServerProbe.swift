import Foundation

/// What `GET /__harness/api/server` answers before anyone signs in (gate.mjs
/// `serverInfo`): enough to tell that an address is a Vertex server and how
/// it signs people in.
struct ServerInfo: Equatable {
    var url: URL
    var name: String
    var host: String
    /// GitHub sign-in is set up (an admin created the sign-in app at /__harness/setup).
    var signInReady: Bool
}

enum ServerProbeError: LocalizedError, Equatable {
    case badAddress
    case unreachable(String)
    case notVertex

    var errorDescription: String? {
        switch self {
        case .badAddress: "Enter the server's address, like vertex.example.com."
        case .unreachable(let why): "Couldn't reach that server (\(why))."
        case .notVertex: "That address answers, but it isn't a Vertex server."
        }
    }
}

enum ServerProbe {
    /// Checks an address the person typed. A server from before the server
    /// route (no `/__harness/api/server`) is still recognized by its sign-in page.
    static func check(_ raw: String, session: URLSession = .shared) async throws -> ServerInfo {
        guard let url = ServerAddress.parse(raw) else { throw ServerProbeError.badAddress }
        let host = url.host() ?? raw
        let (data, status) = try await get(url.appending(path: "__harness/api/server"), session: session)
        if status == 200, let v = try? JSONValue.parse(data), v["product"]?.string == "vertex-harness" {
            return ServerInfo(url: url, name: v["name"]?.string ?? "Vertex", host: host,
                              signInReady: v["signIn"]?["ready"]?.bool ?? true)
        }
        let (_, login) = try await get(url.appending(path: "__harness/login"), session: session)
        if (200..<400).contains(login) { return ServerInfo(url: url, name: "Vertex", host: host, signInReady: true) }
        throw ServerProbeError.notVertex
    }

    private static func get(_ url: URL, session: URLSession) async throws -> (Data, Int) {
        var req = URLRequest(url: url, timeoutInterval: 12)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, resp) = try await session.data(for: req)
            return (data, (resp as? HTTPURLResponse)?.statusCode ?? 0)
        } catch let e as URLError {
            let why: String = switch e.code {
            case .cannotFindHost, .dnsLookupFailed: "no such address"
            case .timedOut: "no answer"
            case .notConnectedToInternet: "offline"
            case .secureConnectionFailed, .serverCertificateUntrusted, .serverCertificateHasBadDate: "its certificate isn't valid"
            case .cannotConnectToHost: "connection refused"
            default: e.localizedDescription
            }
            throw ServerProbeError.unreachable(why)
        }
    }
}
