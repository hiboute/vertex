import XCTest
@testable import Harness

final class StudioTests: XCTestCase {
    func testTheWebStudioEntryOpensTheNativeScreen() {
        let entries = WebSidebar.entries([WebPanel(label: "Studio", svg: "<svg/>")])
        XCTAssertEqual(entries.first?.kind, .studio)
        XCTAssertEqual(entries.first?.identifier, "studio")
        let more = WebSidebar.moreEntries([WebPanel(label: "Studio", svg: nil, more: true)])
        XCTAssertEqual(more.first?.kind, .studio)
    }

    func testPresetsSitUnderTheWebTabs() {
        let c = Demo.studioCatalog
        XCTAssertEqual(c.tabs, [.image, .edit, .video, .videoImage])
        XCTAssertEqual(c.presets(in: .image).map(\.id), ["image_fast", "image_uncensored"])
        XCTAssertEqual(c.presets(in: .edit).map(\.id), ["image_edit"])
        XCTAssertEqual(c.presets(in: .videoImage).map(\.id), ["video_fast_from_image"])
        XCTAssertTrue(c.presets(in: .image)[1].uncensored)
        XCTAssertEqual(c.promptModels.map(\.helper), [false, true, true])
        XCTAssertEqual(c.promptModels.map(\.vision), [false, false, true])
        let video = c.presets(in: .video)[0]
        XCTAssertEqual(video.seconds, Studio.Span(min: 2, max: 10, initial: 5))
        XCTAssertEqual(video.meta, "LTX-2.5 · with sound · about 2 min")
    }

    func testDraftBodyHasOnlyThePresetsKnobs() {
        let c = Demo.studioCatalog
        var d = Studio.Draft(c.presets(in: .video)[0])
        XCTAssertEqual(d.aspect, "widescreen")
        XCTAssertEqual(d.quality, "fast")
        XCTAssertEqual(d.seconds, 5)
        XCTAssertFalse(d.canSend)
        d.prompt = "  a fox in the snow  "
        d.seed = "42"
        d.negative = " "
        let b = d.body(autoStart: true)
        XCTAssertEqual(b["preset"]?.string, "video_fast")
        XCTAssertEqual(b["prompt"]?.string, "a fox in the snow")
        XCTAssertEqual(b["seconds"]?.int, 5)
        XCTAssertEqual(b["seed"]?.int, 42)
        XCTAssertEqual(b["rewrite"]?.string, "auto")
        XCTAssertEqual(b["autoStart"]?.bool, true)
        XCTAssertNil(b["negative"])
        XCTAssertNil(b["image"])

        // The edit preset needs its start image, and keeps no aspect or length.
        var e = d.switched(to: c.presets(in: .edit)[0])
        XCTAssertEqual(e.prompt, d.prompt)
        XCTAssertTrue(e.missingImage)
        XCTAssertFalse(e.canSend)
        e.image = "up-1"
        XCTAssertTrue(e.canSend)
        let eb = e.body(autoStart: false)
        XCTAssertEqual(eb["image"]?.string, "up-1")
        XCTAssertNil(eb["aspect"])
        XCTAssertNil(eb["seconds"])
        XCTAssertNil(eb["autoStart"])
    }

    func testJobsReadAsTheWebQueue() {
        let jobs = Demo.studioJobs
        XCTAssertEqual(jobs.map(\.status), ["Running 42 %", "Done in 38 s", "Failed"])
        XCTAssertTrue(jobs[0].isActive)
        XCTAssertNil(jobs[0].cover)
        XCTAssertEqual(jobs[1].cover?.filename, "o2.png")
        let retry = jobs[2].retryBody
        XCTAssertEqual(retry["preset"]?.string, "image_edit")
        XCTAssertEqual(retry["prompt"]?.string, "Make the sofa green")
    }

    func testStateAndHelperLoading() {
        let s = Demo.studioState
        XCTAssertEqual(s.title, "Studio ready on gpu-1")
        XCTAssertEqual(s.note, "Gives the LLM back after 20 idle min")
        XCTAssertEqual(s.fallbackLabel, "Qwen3.8 27B (Studio)")
        XCTAssertNotNil(s.comfyURL)
        XCTAssertEqual(Studio.State(["state": "off", "comfyUrl": "off"]).comfyURL, nil)
        XCTAssertEqual(Studio.written(["loading": true, "error": "Loading Gemma"]), .loading("Loading Gemma"))
        XCTAssertEqual(Studio.written(["prompt": "p", "model": "spark"]), .prompt("p"))
    }
}
