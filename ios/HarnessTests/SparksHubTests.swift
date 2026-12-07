import XCTest
@testable import Harness

/// The model hub's parsing and rules, against the answers of vertex-plugins sparks 1.1.0.
final class SparksHubTests: XCTestCase {
    private let sparks: JSONValue = [
        "controls": true,
        "sparks": [
            ["name": "gpu-1", "ok": true, "memory": ["used": 0, "total": 128_000_000_000]],
            ["name": "gpu-2", "ok": true, "memory": ["used": 0, "total": 128_000_000_000]],
        ],
        "jobs": [
            ["id": "d", "title": "Download org/a (Q4_K_M)", "state": "running", "progress": .number(0.5)],
            ["id": "c", "title": "Copy m → gpu-2", "state": "running"],
            ["id": "x", "title": "Download org/old", "state": "done"],
        ],
        "jobRefs": ["d": ["repo": "org/a"], "c": ["model": "m"], "x": ["repo": "org/old"]],
    ]

    func testJobRefsAndMatching() {
        let s = Sparks.State(sparks)
        XCTAssertEqual(s.jobs.first?.repo, "org/a")
        XCTAssertEqual(Sparks.job(in: s.jobs, repo: "ORG/A")?.id, "d")
        XCTAssertEqual(Sparks.job(in: s.jobs, model: "m")?.id, "c")
        XCTAssertNil(Sparks.job(in: s.jobs, repo: "org/old"))  // done
    }

    func testFit() {
        let s = Sparks.State(sparks).sparks
        XCTAssertEqual(Sparks.fit(37e9, sparks: s), .one(left: 128e9 - 37e9 * 1.2))
        XCTAssertEqual(Sparks.fit(150e9, sparks: s), .both(left: 256e9 - 150e9 * 1.2))
        XCTAssertEqual(Sparks.fit(300e9, sparks: s), .no)
        XCTAssertNil(Sparks.fit(nil, sparks: s))
        XCTAssertEqual(Sparks.Fit.one(left: 40e9).labelWithLeft, "fits one Spark · 40 GB left")
    }

    func testDestinationsAndDisk() throws {
        let d = Sparks.destinations(["gpu-1", "gpu-2"])
        XCTAssertEqual(d.map(\.label), ["gpu-1", "gpu-2", "gpu-1 + copy to gpu-2"])
        XCTAssertEqual(Sparks.defaultDestination(.both(left: 1), nodes: ["gpu-1", "gpu-2"])?.id, "gpu-1+")
        XCTAssertEqual(Sparks.defaultDestination(.one(left: 1), nodes: ["gpu-1", "gpu-2"])?.id, "gpu-1")
        let lib = Sparks.Library(["models": [], "totals": ["gpu-1": ["free": .number(500e9)], "gpu-2": ["free": .number(50e9)]]])
        XCTAssertNil(Sparks.shortOfDisk(100e9, dest: d[0], library: lib))
        XCTAssertEqual(Sparks.shortOfDisk(100e9, dest: d[2], library: lib), "gpu-2")
    }

    func testDownloadAndDeleteBodies() {
        XCTAssertEqual(Sparks.Action.download(repo: "org/a", node: "gpu-1", copyTo: ["gpu-2"], include: ["a-Q4_K_M.gguf"], label: "Q4_K_M").body,
                       ["action": "download", "repo": "org/a", "node": "gpu-1", "copy_to": ["gpu-2"], "include": ["a-Q4_K_M.gguf"], "label": "Q4_K_M"])
        XCTAssertEqual(Sparks.Action.delete(model: "m", node: "gpu-2", confirm: "m").body,
                       ["action": "library_delete", "model": "m", "node": "gpu-2", "confirm": "m"])
        XCTAssertEqual(Sparks.Action.copy(model: "m", to: "gpu-2").body, ["action": "copy", "model": "m", "to": "gpu-2"])
        XCTAssertEqual(Sparks.Action.verify(model: "m", node: "gpu-1").body, ["action": "verify", "model": "m", "node": "gpu-1"])
    }

    func testLibraryAndDeviceList() {
        let lib = Sparks.Library([
            "models": [
                ["id": "a", "name": "Alpha", "repo": "org/a", "size": .number(10e9), "lastUsed": 100,
                 "on": ["gpu-1": ["size": .number(10e9)], "gpu-2": ["size": .number(10e9)]], "deletable": ["gpu-1": ["ok": false, "reason": "serving now"]]],
                ["id": "b", "name": "Beta", "repo": "org/b", "size": .number(50e9), "serving": ["gpu-2"], "unused": false,
                 "on": ["gpu-2": ["size": .number(50e9)], "gpu-1": ["size": .number(1e9), "partial": true]]],
                ["id": "c", "name": "Gamma", "size": .number(5e9), "unused": true, "on": ["gpu-1": ["size": .number(5e9)]]],
            ],
            "totals": ["gpu-1": ["free": .number(1.2e12)], "gpu-2": ["free": .number(900e9)]],
        ])
        let nodes = ["gpu-1", "gpu-2"]
        XCTAssertEqual(lib.head(nodes: nodes), "3 models · 1.2 TB free on gpu-1, 900 GB on gpu-2")
        XCTAssertEqual(lib.have(repo: "ORG/B"), ["gpu-2"])
        XCTAssertEqual(lib.models[0].deletable["gpu-1"], Sparks.Deletable(ok: false, reason: "serving now"))
        XCTAssertEqual(Sparks.device(lib, query: "", where: .all, sort: .used, nodes: nodes).map(\.id), ["b", "a", "c"])
        XCTAssertEqual(Sparks.device(lib, query: "", where: .both, sort: .name, nodes: nodes).map(\.id), ["a"])
        XCTAssertEqual(Sparks.device(lib, query: "", where: .one, sort: .size, nodes: nodes).map(\.id), ["b", "c"])
        XCTAssertEqual(Sparks.device(lib, query: "", where: .unused, sort: .used, nodes: nodes).map(\.id), ["c"])
        XCTAssertEqual(Sparks.device(lib, query: "org/a", where: .all, sort: .used, nodes: nodes).map(\.id), ["a"])
        XCTAssertEqual(lib.models[1].usedLabel, "serving on gpu-2")
        XCTAssertEqual(lib.models[2].usedLabel, "never used")
    }

    func testHubModelAndDefaultVariant() throws {
        let m = try XCTUnwrap(Sparks.HubModel([
            "id": "org/x-GGUF", "org": "org", "name": "x-GGUF", "likes": 1234, "downloads": 12_345_678, "gguf": true,
            "created": "2026-11-28T10:00:00.000Z", "params": .number(35e9), "readme": "# x",
            "variants": [["id": "|Q2_K", "label": "Q2_K", "bytes": .number(10e9), "include": ["x-Q2_K.gguf"], "files": 1],
                         ["id": "|Q4_K_M", "label": "Q4_K_M", "bytes": .number(20e9), "include": ["x-Q4_K_M.gguf"], "files": 1]],
        ]))
        XCTAssertEqual(m.row.created, Date(timeIntervalSince1970: 1_795_860_000))
        XCTAssertEqual(Sparks.defaultVariant(m, sparks: Sparks.State(sparks).sparks)?.label, "Q4_K_M")
        XCTAssertEqual(Sparks.compact(m.row.likes), "1.2K")
        XCTAssertEqual(Sparks.compact(m.row.downloads), "12M")
        XCTAssertEqual(Sparks.paramsText(m.row.params), "35B")
        XCTAssertEqual(Sparks.gb(21.9e9), "22 GB")
        XCTAssertEqual(Sparks.downloadNote(21.9e9), "Downloads run on the Sparks at their 80 MB/s cap: about 5 min.")
    }
}
