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
        let (data, status) = try await get(url.appending(path: infoPath), session: session)
        if status == 200, let v = try? JSONValue.parse(data), v["product"]?.string == "vertex-harness" {
            return ServerInfo(url: url, name: v["name"]?.string ?? "Vertex", host: host,
                              signInReady: v["signIn"]?["ready"]?.bool ?? true)
        }
        let (_, login) = try await get(url.appending(path: "__harness/login"), session: session)
        if (200..<400).contains(login) { return ServerInfo(url: url, name: "Vertex", host: host, signInReady: true) }
        throw ServerProbeError.notVertex
    }

    /// The new address of a server that moved: its old one answers with a permanent
    /// redirect (301, 308) to an https address where a Vertex server answers. Nil when it
    /// has not moved. No cookie is sent: the person signs in again at the new address.
    static func moved(from base: URL, session: URLSession = .shared) async -> URL? {
        let req = URLRequest(url: base.appending(path: infoPath), timeoutInterval: 12)
        guard let (_, resp) = try? await session.data(for: req, delegate: KeepRedirect()), let http = resp as? HTTPURLResponse,
              let target = movedAddress(from: base, status: http.statusCode, location: http.value(forHTTPHeaderField: "Location")),
              let info = try? await check(target.absoluteString, session: session) else { return nil }
        return info.url
    }

    /// The server root a permanent redirect points to; nil for any other answer, a
    /// redirect within the same server, or one that leaves https.
    static func movedAddress(from base: URL, status: Int, location: String?) -> URL? {
        guard status == 301 || status == 308, let location,
              let to = URL(string: location, relativeTo: base)?.absoluteURL, to.scheme?.lowercased() == "https",
              let root = ServerAddress.parse(to.absoluteString), root != ServerAddress.parse(base.absoluteString) else { return nil }
        return root
    }

    private static let infoPath = "__harness/api/server"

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

/// Hands a redirect back as the answer instead of following it.
private final class KeepRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
}
