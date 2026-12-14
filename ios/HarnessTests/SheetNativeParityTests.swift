import XCTest
@testable import Harness

/// The Sheets editor on par with the web's Artifacts 1.1.0: the new fields of a sheet and of its
/// computed cells, the walkthrough, "How is this computed?", function help, the filter and sorting.
final class SheetNativeParityTests: XCTestCase {
    private let sheet: JSONValue = [
        "tabs": [[
            "id": "t1", "name": "Orders", "rows": 40, "cols": 8, "widths": ["A": 150],
            "freeze": ["rows": 1, "cols": 1], "grid": false,
            "cells": [
                "A1": ["v": "Item", "b": true, "f": "#f2f1ee"],
                "B1": ["v": "Qty"],
                "C1": ["v": "Status"],
                "A2": ["v": "Tea", "s": true, "w": true],
                "B2": ["v": "3", "n": "custom", "p": "#,##0;[Red](#,##0)"],
                "C2": ["v": "Paid", "ty": "dropdown", "opts": ["Due", "Paid", "Late"]],
                "A3": ["v": "Coffee"],
                "B3": ["v": "8"],
                "C3": ["v": "Due", "ty": "dropdown", "opts": ["Due", "Paid", "Late"]],
                "D3": ["v": "Asha", "ty": "person"],
            ],
            "charts": [["id": "c1", "type": "hbar", "range": "A1:B3", "title": "Qty by item", "at": "F2", "w": 400, "h": 260]],
            "cf": [
                ["id": "r1", "range": "B2:B31", "type": "gt", "value": "5", "s": ["f": "#fde2e1", "c": "#9b1c1c"]],
                ["id": "r2", "range": "B2:B31", "type": "scale", "colors": ["#ffffff", "#57bb8a"]],
            ],
        ]],
    ]

    func testTabReadsFreezeGridChartsAndRules() throws {
        let tab = try XCTUnwrap(SheetFormat.tabs(sheet).first)
        XCTAssertEqual(tab.freezeRows, 1)
        XCTAssertEqual(tab.freezeCols, 1)
        XCTAssertFalse(tab.grid)
        XCTAssertEqual(tab.charts, [SheetChartModel(id: "c1", type: "hbar", range: "A1:B3", title: "Qty by item", at: "F2", w: 400, h: 260)])
        XCTAssertEqual(tab.rules.map(\.id), ["r1", "r2"])
        XCTAssertEqual(tab.rules[0].look, SheetLook(f: "#fde2e1", c: "#9b1c1c"))
        XCTAssertEqual(tab.rules[0].summary, "B2:B31: greater than 5")
        XCTAssertEqual(tab.rules[1].colors, ["#ffffff", "#57bb8a"])
        XCTAssertEqual(tab.rules[1].swatch, "#57bb8a")
    }

    func testAnOlderSheetStillReads() throws {
        let tab = try XCTUnwrap(SheetFormat.tabs(["tabs": [["id": "t1", "name": "Sheet1", "cells": ["A1": ["v": "1"]]]]]).first)
        XCTAssertEqual(tab.freezeRows, 0)
        XCTAssertTrue(tab.grid)
        XCTAssertTrue(tab.charts.isEmpty)
        XCTAssertTrue(tab.rules.isEmpty)
        XCTAssertEqual(tab.cells["A1"]?.opts, [])
        XCTAssertNil(tab.cells["A1"]?.p)
    }

    func testCellReadsStrikeWrapPatternAndOptions() throws {
        let tab = try XCTUnwrap(SheetFormat.tabs(sheet).first)
        XCTAssertEqual(tab.cells["A2"]?.s, true)
        XCTAssertEqual(tab.cells["A2"]?.w, true)
        XCTAssertEqual(tab.cells["B2"]?.n, "custom")
        XCTAssertEqual(tab.cells["B2"]?.p, "#,##0;[Red](#,##0)")
        XCTAssertEqual(tab.cells["C2"]?.type, "dropdown")
        XCTAssertEqual(tab.cells["C2"]?.opts, ["Due", "Paid", "Late"])
        XCTAssertEqual(tab.cells["D3"]?.type, "person")
    }

    func testStyleChangesApplyLocally() {
        var cell = SheetCellModel()
        cell.apply(["s": .bool(true), "w": .bool(true), "n": .string("custom"), "p": .string("0.0%"), "type": .string("dropdown"), "opts": .array(["A", "B"])])
        XCTAssertTrue(cell.s)
        XCTAssertTrue(cell.w)
        XCTAssertEqual(cell.p, "0.0%")
        XCTAssertEqual(cell.type, "dropdown")
        XCTAssertEqual(cell.opts, ["A", "B"])
        cell.apply(["s": .null, "p": .null, "type": .null, "opts": .null])
        XCTAssertFalse(cell.s)
        XCTAssertNil(cell.p)
        XCTAssertNil(cell.type)
        XCTAssertEqual(cell.opts, [])
    }

    func testComputedCellsCarryWhySourceColourAndLook() {
        let computed = SheetFormat.computed([
            "t1": [
                "D34": ["t": "#DIV/0!", "k": "e", "why": "It divides by zero, or by an empty cell."],
                "E34": ["t": "#DIV/0!", "k": "e", "why": "It reads D34, which shows #DIV/0!.", "src": "D34"],
                "B2": ["t": "(3)", "k": "n", "c": "#c0392b", "x": ["f": "#fde2e1", "c": "#9b1c1c", "b": true]],
            ],
        ])
        XCTAssertEqual(computed["t1"]?["D34"]?.why, "It divides by zero, or by an empty cell.")
        XCTAssertNil(computed["t1"]?["D34"]?.src)
        XCTAssertEqual(computed["t1"]?["E34"]?.src, "D34")
        XCTAssertEqual(computed["t1"]?["B2"]?.c, "#c0392b")
        XCTAssertEqual(computed["t1"]?["B2"]?.x, SheetLook(f: "#fde2e1", c: "#9b1c1c", b: true))
    }

    func testRuleJSONIsWhatAddRuleSends() {
        let rule = SheetRuleModel(id: "r9", range: "D2:D31", type: "between", value: "10", value2: "20", look: SheetLook(f: "#fff3a3", c: "#7a5c00"))
        XCTAssertEqual(rule.json, ["id": "r9", "range": "D2:D31", "type": "between", "value": "10", "value2": "20", "s": ["f": "#fff3a3", "c": "#7a5c00"]])
        XCTAssertEqual(rule.summary, "D2:D31: between 10 and 20")
        XCTAssertEqual(SheetRuleModel(id: "r", range: "A1:A9", type: "top", count: 3).summary, "A1:A9: top values 3")
    }

    func testBoxParsesAndOrders() throws {
        let box = try XCTUnwrap(SheetBox.parse("C9:$B$2"))
        XCTAssertEqual(box, SheetBox((1, 1), (2, 8)))
        XCTAssertEqual(box.text, "B2:C9")
        XCTAssertEqual(box.rowCount, 8)
        XCTAssertEqual(box.colCount, 2)
        XCTAssertTrue(box.contains(2, 5))
        XCTAssertEqual(SheetBox.parse("d4")?.text, "D4")
        XCTAssertNil(SheetBox.parse("B2:C9:D1"))
        XCTAssertNil(SheetBox.parse("total"))
        XCTAssertEqual(SheetBox((0, 0), (1, 1)).keys(), ["A1", "B1", "A2", "B2"])
    }

    func testGuideIsReadAndOnlyRecentOnesShowOnOpen() throws {
        let fresh = try XCTUnwrap(SheetGuide(["seq": 2, "at": "2026-12-14T10:00:00.000Z", "stops": [["tab": "t1", "range": "B2:C31", "say": "Each order has a quantity and a unit price."]]]))
        XCTAssertEqual(fresh.seq, 2)
        XCTAssertEqual(fresh.stops, [SheetGuideStop(tab: "t1", range: "B2:C31", say: "Each order has a quantity and a unit price.")])
        let at = try XCTUnwrap(fresh.at)
        XCTAssertTrue(fresh.isFresh(now: at.addingTimeInterval(60)))
        XCTAssertFalse(fresh.isFresh(now: at.addingTimeInterval(3600)))
        XCTAssertNil(SheetGuide(nil))
        XCTAssertNil(SheetGuide(["seq": 1, "stops": []]))
    }

    func testExplainReadsRefsFunctionsAndError() throws {
        let v: JSONValue = [
            "tab": "Orders", "cell": "D34", "raw": "=D32/B33", "shown": "#DIV/0!", "kind": "formula", "label": "Average per unit / Total",
            "refs": [
                ["ref": "D32", "tab": "t1", "cell": "D32", "label": "Total", "shown": "8,866.00", "formula": "=SUM(D2:D31)"],
                ["ref": "B33", "tab": "t1", "cell": "B33", "label": "Qty", "shown": ""],
                ["ref": "B2:B31", "tab": "t1", "range": "B2:B31", "label": "Qty", "cells": 30, "filled": 30, "numbers": 30, "total": "182"],
                ["ref": "Gone!A1", "missing": true],
            ],
            "functions": [["name": "SUM", "help": "SUM(values...): the total of the numbers."]],
            "error": ["code": "#DIV/0!", "why": "It divides by zero, or by an empty cell."],
        ]
        let e = try XCTUnwrap(SheetExplain(v))
        XCTAssertEqual(e.kind, "formula")
        XCTAssertEqual(e.refs.count, 4)
        XCTAssertEqual(e.refs[0].detail, "8,866.00, from =SUM(D2:D31)")
        XCTAssertEqual(e.refs[1].detail, "(empty), typed in")
        XCTAssertEqual(e.refs[2].detail, "30 cells, 30 numbers, adding up to 182")
        XCTAssertEqual(e.refs[3].detail, "A tab that is not there.")
        XCTAssertEqual(e.functions.map(\.name), ["SUM"])
        XCTAssertEqual(e.errorCode, "#DIV/0!")
        XCTAssertEqual(SheetExplain(["cell": "A1", "raw": "12"])?.kind, "input")
    }

    func testFormulaHintSuggestsThenHelps() {
        let fns = [SheetFunction(name: "SUM", help: "SUM(values...): the total."), SheetFunction(name: "SUMIF", help: "SUMIF(range, test, [sum_range])."),
                   SheetFunction(name: "AVERAGE", help: "AVERAGE(values...).")]
        let typing = SheetFormat.formulaHint("=SU", functions: fns)
        XCTAssertEqual(typing?.word, "SU")
        XCTAssertEqual(typing?.matches.map(\.name), ["SUM", "SUMIF"])
        XCTAssertEqual(SheetFormat.pickFunction("=SU", word: "SU", name: "SUMIF"), "=SUMIF(")
        let inside = SheetFormat.formulaHint("=SUM(B2:B9, AVERAGE(C2", functions: fns)
        XCTAssertEqual(inside?.inside?.name, "AVERAGE")
        XCTAssertEqual(inside?.matches, [])
        XCTAssertEqual(SheetFormat.formulaHint("=SUM(B2:B9)+", functions: fns), nil)
        XCTAssertNil(SheetFormat.formulaHint("SU", functions: fns))
        XCTAssertNil(SheetFormat.formulaHint("=SU", functions: []))
    }

    func testFilterHidesRowsUnderTheHeaderOnly() throws {
        let tab = try XCTUnwrap(SheetFormat.tabs(sheet).first)
        let shown: [String: SheetShown] = ["C1": SheetShown(t: "Status", k: "s"), "C2": SheetShown(t: "Paid", k: "s"), "C3": SheetShown(t: "Due", k: "s")]
        let values = SheetFormat.filterValues(col: 2, head: 0, tab: tab, shown: shown)
        XCTAssertEqual(values.map(\.0), ["Due", "Paid", ""])
        XCTAssertEqual(values.last?.1, 37)
        let filter = SheetFilter(tab: "t1", col: 2, head: 0, hide: ["Paid"])
        XCTAssertEqual(SheetFormat.hiddenRows(filter, tab: tab, shown: shown), [1])
        XCTAssertEqual(SheetFormat.hiddenRows(SheetFilter(tab: "other", col: 2, head: 0, hide: ["Paid"]), tab: tab, shown: shown), [])
        XCTAssertEqual(SheetFormat.filterHead(tab), 0)
    }

    func testSortCoversTheTableAndKeepsItsHeader() throws {
        var tab = try XCTUnwrap(SheetFormat.tabs(sheet).first)
        let shown: [String: SheetShown] = ["A1": SheetShown(t: "Item", k: "s"), "B1": SheetShown(t: "Qty", k: "s"), "B2": SheetShown(t: "3", k: "n")]
        let plan = SheetFormat.sortPlan(tab: tab, shown: shown, box: SheetBox((1, 4), (1, 4)), col: 1)
        XCTAssertEqual(plan.range, "A1:D3")
        XCTAssertTrue(plan.header)
        tab.freezeRows = 0
        let unframed = SheetFormat.sortPlan(tab: tab, shown: shown, box: SheetBox((0, 1), (1, 2)), col: 1)
        XCTAssertEqual(unframed.range, "A2:B3")
        XCTAssertFalse(unframed.header)
    }

    func testChartOriginSkipsHiddenRows() {
        let widths: [String: Double] = ["A": 150]
        XCTAssertEqual(SheetFormat.origin(of: "C3", widths: widths, headW: 44, rowH: 26, hidden: []), CGPoint(x: 44 + 150 + 100, y: 26 * 3))
        XCTAssertEqual(SheetFormat.origin(of: "C3", widths: widths, headW: 44, rowH: 26, hidden: [1, 5]), CGPoint(x: 294, y: 26 * 2))
    }

    func testPillsFollowTheOptionOrder() {
        XCTAssertEqual(SheetFormat.pillIndex("Paid", options: ["Due", "Paid", "Late"]), 1)
        XCTAssertEqual(SheetFormat.pillIndex("Other", options: ["Due", "Paid"]), 0)
        XCTAssertNotNil(SheetFormat.inkOn("#1e8449"))
        XCTAssertNil(SheetFormat.inkOn(nil))
    }

    func testExportNameIsAFileName() {
        XCTAssertEqual(SheetFormat.exportName("Q1: plan/forecast"), "Q1  plan forecast")
        XCTAssertEqual(SheetFormat.exportName("  "), "Spreadsheet")
    }
}
