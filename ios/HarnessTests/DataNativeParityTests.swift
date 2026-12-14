import XCTest
@testable import Harness

/// The Data editor's Artifacts 1.1.0 features: where numbers come from (sources, freshness,
/// refreshes), calculated columns, KPI change and target, live numbers in text, the formats the
/// server writes, and the grid at phone width.
final class DataNativeParityTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private func iso(_ d: Date) -> JSONValue { .string(ISO8601DateFormatter().string(from: d)) }

    func testDatasetDecodesItsSourceFreshnessAndCalculatedColumns() {
        let v: JSONValue = [
            "id": "d1", "name": "Open issues", "columns": [["name": "number", "type": "number"]], "rows": [[42], [43]],
            "source": ["kind": "connector", "connector": "github", "tool": "list_issues", "args": ["state": "open"], "refresh": "open"],
            "description": "Open issues of the app repository.", "link": "https://github.com/acme/app/issues",
            "updated": ["at": iso(now.addingTimeInterval(-3 * 3600)), "by": "refresh"], "staleAfterHours": 2,
            "calcs": [["name": "double", "expr": "number * 2"]],
        ]
        let ds = DataDashSet(v)
        XCTAssertEqual(ds.source?.kind, "connector")
        XCTAssertEqual(ds.source?.connector, "github")
        XCTAssertTrue(ds.isLive)
        XCTAssertTrue(ds.source?.refreshesOnOpen ?? false)
        XCTAssertEqual(ds.description, "Open issues of the app repository.")
        XCTAssertEqual(ds.linkURL?.host(), "github.com")
        XCTAssertEqual(ds.updatedBy, "refresh")
        XCTAssertEqual(ds.updatedByWords, " by a refresh")
        XCTAssertTrue(ds.isStale(now: now), "updated 3 h ago, stale after 2 h")
        XCTAssertFalse(ds.isStale(now: now.addingTimeInterval(-2 * 3600)))
        XCTAssertEqual(ds.calcs, [DataDashCalc(name: "double", expr: "number * 2")])
        XCTAssertEqual(DataDashSource.badge(ds.source).label, "Live")
        XCTAssertEqual(DataDashSource.sentence(ds.source), "Read from github with list_issues, refreshed each time the dashboard opens.")
    }

    func testAnOlderPluginsDatasetStillDecodes() {
        let ds = DataDashSet(["id": "d1", "name": "Sales", "columns": [["name": "region", "type": "text"]], "rows": [["North"]]])
        XCTAssertNil(ds.source)
        XCTAssertFalse(ds.isLive)
        XCTAssertFalse(ds.isStale(now: now))
        XCTAssertTrue(ds.calcs.isEmpty)
        XCTAssertNil(ds.linkURL)
        XCTAssertEqual(DataDashSource.badge(nil).label, "Source not given")
        XCTAssertEqual(DataDashSource.sentence(nil), "Where these numbers come from is not recorded.")
        XCTAssertNil(DataDashSource(["kind": "mystery"]), "an unknown kind is no source")
        XCTAssertNil(DataDashSet(["id": "d", "link": "javascript:alert(1)"]).linkURL)
    }

    func testSourceSentencesSayWhereRowsComeFrom() {
        XCTAssertEqual(DataDashSource.sentence(DataDashSource(["kind": "file", "file": "sales-2024.csv"])), "Imported from sales-2024.csv.")
        XCTAssertEqual(DataDashSource.sentence(DataDashSource(["kind": "paste"])), "Pasted by hand.")
        XCTAssertEqual(DataDashSource.sentence(DataDashSource(["kind": "agent", "note": "from the annual report"])), "Gathered by Vertex: from the annual report")
        XCTAssertEqual(DataDashSource.sentence(DataDashSource(["kind": "sample"])), "Sample data, not real numbers.")
        XCTAssertEqual(DataDashSource.sentence(DataDashSource(["kind": "connector", "connector": "github", "tool": "list_issues", "refresh": "manual"])),
                       "Read from github with list_issues, refreshed when you ask.")
        XCTAssertEqual(DataDashSource.badge(DataDashSource(["kind": "sample"])).tone, "sample")
        XCTAssertEqual(DataDashSource.badge(DataDashSource(["kind": "file"])).label, "File")
    }

    func testStateDecodesSummaryRefreshesAndCalculatedCells() {
        let v: JSONValue = [
            "data": [
                "datasets": [
                    ["id": "d1", "name": "Sales", "columns": [["name": "revenue", "type": "number"], ["name": "cost", "type": "number"]], "rows": [[1200, 700]],
                     "source": ["kind": "file", "file": "sales.csv"], "calcs": [["name": "margin", "expr": "revenue - cost"]]],
                    ["id": "d2", "name": "Open issues", "columns": [], "rows": [],
                     "source": ["kind": "connector", "connector": "github", "tool": "list_issues"]],
                    ["id": "d3", "name": "Manual", "columns": [], "rows": [],
                     "source": ["kind": "connector", "connector": "linear", "tool": "list_issues", "refresh": "manual"]],
                ],
                "widgets": [["id": "w1", "kind": "kpi", "dataset": "d1"], ["id": "w2", "kind": "table", "dataset": "d2"]],
                "summary": "Revenue reached {{w1}}.",
            ],
            "results": [:],
            "refreshes": ["d2": ["ok": false, "at": "2026-12-14T10:00:00.000Z", "connector": "github", "code": "approval_required", "message": "This page needs your OK to use github."]],
            "calcs": ["d1": ["columns": [["name": "margin", "type": "number", "calc": "revenue - cost"]], "rows": [[500]], "errors": [:]]],
        ]
        let s = DataDashState(v)
        XCTAssertEqual(s.summary, "Revenue reached {{w1}}.")
        XCTAssertEqual(s.refreshOnOpen.map(\.id), ["d2"], "a manual live source waits for Refresh")
        XCTAssertEqual(s.failedRuns.map { $0.set.id }, ["d2"])
        XCTAssertTrue(s.failedRuns.first?.run.needsApproval ?? false)
        XCTAssertEqual(s.sourceProblems(now: now), 1)
        XCTAssertEqual(s.columns(of: "d1").map(\.name), ["revenue", "cost", "margin"])
        XCTAssertEqual(s.calcCells["d1"]?.rows.first?.first?.double, 500)
        XCTAssertEqual(s.users(of: "d1").map(\.id), ["w1"])

        let old = DataDashState(["data": ["datasets": [], "widgets": []], "results": [:]])
        XCTAssertEqual(old.summary, "")
        XCTAssertTrue(old.refreshes.isEmpty)
        XCTAssertTrue(old.failedRuns.isEmpty)
    }

    func testARefreshSaysWhatHappened() {
        let at = now.addingTimeInterval(-10)
        let fresh = DataDashRun(["ok": true, "at": iso(at), "rows": 2, "changed": true])
        XCTAssertEqual(fresh.words(now: now), "Last refresh just now: 2 rows, new numbers")
        XCTAssertEqual(DataDashRun(["ok": true, "at": iso(at), "rows": 2, "changed": false]).words(now: now), "Last refresh just now: no change")
        let failed = DataDashRun(["ok": false, "at": iso(at), "code": "tool_error", "message": "Rate limited."])
        XCTAssertFalse(failed.needsApproval)
        XCTAssertEqual(failed.words(now: now), "Last refresh failed: Rate limited.")
    }

    func testWidgetDecodesAndSendsTheNewFields() {
        let w = DataDashWidget(["id": "w1", "kind": "kpi", "dataset": "d1", "x": "month", "y": ["revenue"], "agg": "sum",
                                "target": 12000, "good": "down", "latest": true, "compare": "none", "grain": "month",
                                "measures": [["name": "Win rate", "expr": "sum(won) / count()"]], "note": "April is partial."])
        XCTAssertEqual(w.target, 12000)
        XCTAssertEqual(w.good, "down")
        XCTAssertTrue(w.latest)
        XCTAssertEqual(w.compare, "none")
        XCTAssertEqual(w.grain, "month")
        XCTAssertEqual(w.measures, [DataDashMeasure(name: "Win rate", expr: "sum(won) / count()")])
        XCTAssertEqual(w.note, "April is partial.")
        let op = w.updateOp()
        XCTAssertEqual(op["target"], JSONValue.number(12000))
        XCTAssertEqual(op["good"]?.string, "down")
        XCTAssertEqual(op["latest"]?.bool, true)
        XCTAssertEqual(op["grain"]?.string, "month")
        XCTAssertEqual(op["measures"]?[0]?["expr"]?.string, "sum(won) / count()")
        XCTAssertEqual(op["note"]?.string, "April is partial.")

        let bar = DataDashWidget(["id": "w2", "kind": "bar", "horizontal": true, "stacked": true])
        XCTAssertTrue(bar.horizontal)
        XCTAssertTrue(bar.stacked)
        XCTAssertEqual(bar.good, "up")
        XCTAssertEqual(bar.compare, "previous")
        XCTAssertNil(bar.updateOp()["target"], "a chart sends no KPI fields")
        XCTAssertNil(DataDashWidget(["id": "t", "kind": "text", "text": "Hi"]).updateOp()["grain"], "a text widget sends its text only")
    }

    func testFormulasRoundTripThroughTheEditField() {
        let list = DataDashMeasure.parse("Win rate = sum(won) / count()\n  sum(revenue)\n\nif(a == b, 1, 0)\nx\ny")
        XCTAssertEqual(list, [DataDashMeasure(name: "Win rate", expr: "sum(won) / count()"), DataDashMeasure(name: "", expr: "sum(revenue)"),
                              DataDashMeasure(name: "", expr: "if(a == b, 1, 0)"), DataDashMeasure(name: "", expr: "x")], "at most four")
        XCTAssertEqual(DataDashMeasure.text(Array(list.prefix(2))), "Win rate = sum(won) / count()\nsum(revenue)")
    }

    func testNumbersAndPeriodsAsTheServerWritesThem() {
        XCTAssertEqual(DataDashFormat.server(10750, format: "currency"), "$10,750")
        XCTAssertEqual(DataDashFormat.server(1200, format: "currency:EUR"), "\u{20AC}1,200")
        XCTAssertEqual(DataDashFormat.server(1234.5), "1,234.5")
        XCTAssertEqual(DataDashFormat.server(6500), "6,500")
        XCTAssertEqual(DataDashFormat.server(2_500_000), "2.5M")
        XCTAssertEqual(DataDashFormat.server(0.1234, format: "percent"), "12.3%")
        XCTAssertEqual(DataDashFormat.server(nil), "-")
        XCTAssertEqual(DataDashFormat.changeText(0.117), "\u{25B2} +11.7%")
        XCTAssertEqual(DataDashFormat.changeText(-0.032), "\u{25BC} -3.2%")
        XCTAssertEqual(DataDashFormat.pretty("2024-03"), "Mar 2024")
        XCTAssertEqual(DataDashFormat.pretty("2024-03", short: true), "Mar '24")
        XCTAssertEqual(DataDashFormat.pretty("2024-Q1"), "Q1 2024")
        XCTAssertEqual(DataDashFormat.pretty("2024-03-05"), "5 Mar 2024")
        XCTAssertEqual(DataDashFormat.pretty("2024-03-05", short: true), "5 Mar")
        XCTAssertEqual(DataDashFormat.pretty("North"), "North")
        XCTAssertEqual(DataDashFormat.pretty("2024-13"), "2024-13")
        XCTAssertEqual(DataDashChart.readableLabels(["2024-01", "2024-02"]), ["Jan '24", "Feb '24"])
        XCTAssertEqual(DataDashChart.readableLabels(["2023-03-05", "2024-03-05"]), ["5 Mar 2023", "5 Mar 2024"], "short labels would merge")
        XCTAssertEqual(DataDashFormat.ago(now.addingTimeInterval(-30), now: now), "just now")
        XCTAssertEqual(DataDashFormat.ago(now.addingTimeInterval(-300), now: now), "5 min ago")
        XCTAssertEqual(DataDashFormat.ago(now.addingTimeInterval(-7200), now: now), "2 h ago")
        XCTAssertEqual(DataDashFormat.fileSlug("Sales review: Q1 \u{00E9}t\u{00E9}", fallback: "dashboard"), "sales-review-q1-ete")
        XCTAssertEqual(DataDashFormat.fileSlug("***", fallback: "dashboard"), "dashboard")
    }

    func testLiveTokensShowTheWidgetsNumbers() {
        let results: [String: JSONValue] = [
            "w1": ["kind": "kpi", "display": "$10,750", "change": .number(0.117), "period": "2024-04", "vs": "2024-03", "label": "Sum of revenue",
                   "target": 12000, "targetDisplay": "$12,000"],
            "w2": ["kind": "bar", "labels": ["North", "South"], "series": [["name": "revenue", "values": [6500, 4250]]], "format": "auto", "total": 8],
            "w3": ["kind": "kpi", "error": "No column \"x\"."],
        ]
        let text = "Revenue reached {{w1}} ({{ w1.change }}, {{w1.period}} vs {{w1.vs}}); {{w2.top}} leads with {{w2.value}} over {{w2.rows}} rows. {{w3}} and {{nope}} stay."
        XCTAssertEqual(DataDashLive.fill(text, results: results),
                       "Revenue reached **$10,750** (**+11.7%**, **Apr 2024** vs **Mar 2024**); **North** leads with **6,500** over **8** rows. {{w3}} and {{nope}} stay.")
        XCTAssertEqual(DataDashLive.value(results["w1"], field: "target"), "$12,000")
        XCTAssertEqual(DataDashLive.value(results["w2"], field: "change"), "-34.6%")
        XCTAssertEqual(DataDashLive.fill("No tokens here.", results: results), "No tokens here.")
    }

    func testKPILinesShowPeriodChangeAndTarget() {
        let r: JSONValue = ["kind": "kpi", "label": "Sum of cost", "period": "2024-04", "vs": "2024-03", "change": .number(0.125),
                            "target": 12000, "targetDisplay": "$12,000", "progress": .number(0.9)]
        XCTAssertEqual(DataDashKPI.label(r, latest: true), "Sum of cost \u{00B7} Apr 2024")
        XCTAssertEqual(DataDashKPI.label(r, latest: false), "Sum of cost", "the change line names the periods")
        XCTAssertEqual(DataDashKPI.targetLine(r), "Target $12,000 \u{00B7} 90%")
        XCTAssertNil(DataDashKPI.targetLine(["kind": "kpi", "display": "1"]))
    }

    func testGridAtPhoneWidth() {
        XCTAssertEqual(DataEditorView.gridColumns(width: 1100), 4)
        XCTAssertEqual(DataEditorView.gridColumns(width: 376), 2, "an iPhone: KPIs two by two")
        XCTAssertEqual(DataEditorView.gridColumns(width: 320), 1)
        let kpi = DataDashWidget(["id": "k", "kind": "kpi", "w": 1])
        let chart = DataDashWidget(["id": "c", "kind": "line", "w": 3])
        XCTAssertEqual(DataEditorView.span(kpi, columns: 2), 1)
        XCTAssertEqual(DataEditorView.span(chart, columns: 2), 2)
        XCTAssertEqual(DataEditorView.span(chart, columns: 4), 3)
        XCTAssertEqual(DataEditorView.span(chart, columns: 1), 1)
    }
}
