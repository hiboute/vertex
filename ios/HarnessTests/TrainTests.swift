import XCTest
@testable import Harness

final class TrainTests: XCTestCase {
    func testTrainIsANativeScreen() {
        XCTAssertEqual(WebSidebar.native("Train"), .train)
        XCTAssertEqual(NavEntry(kind: .train, title: "Train", icon: "brain", order: 0).identifier, "train")
    }

    /// The form goes to the console as train.normalize reads it (client.js toConfig).
    func testDraftConfig() {
        var d = Train.Draft()
        XCTAssertFalse(d.canStart)
        d.model = "gpu-2:Llama-3.2-3B-Instruct"
        d.file = "support-chats.jsonl"
        XCTAssertTrue(d.canStart)
        // No name typed: one is made from the model and the dataset.
        XCTAssertEqual(d.config["name"]?.string, "llama-3.2-3b-instruct-support-chats")
        d.name = "llama-support"
        let c = d.config
        XCTAssertEqual(c["model"]?.string, "gpu-2:Llama-3.2-3B-Instruct")
        XCTAssertEqual(c["method"]?.string, "qlora")
        XCTAssertNil(c["node"])
        XCTAssertEqual(c.at("dataset.file")?.string, "support-chats.jsonl")
        XCTAssertNil(c.at("dataset.hf"))
        XCTAssertEqual(c.at("params.epochs")?.double, 3)
        XCTAssertEqual(c.at("params.max_steps")?.int, 0)
        XCTAssertEqual(c.at("output.merged")?.bool, true)

        d.useSteps = true
        d.fromUpload = false
        d.hf = "mlabonne/FineTome-100k"
        d.fromLibrary = false
        d.hfModel = " unsloth/Qwen3-4B "
        d.node = "gpu-1"
        let c2 = d.config
        XCTAssertEqual(c2.at("params.epochs")?.double, 0)
        XCTAssertEqual(c2.at("params.max_steps")?.int, 60)
        XCTAssertEqual(c2.at("dataset.hf")?.string, "mlabonne/FineTome-100k")
        XCTAssertEqual(c2.at("dataset.split")?.string, "train")
        XCTAssertEqual(c2["model"]?.string, "unsloth/Qwen3-4B")
        XCTAssertEqual(c2["node"]?.string, "gpu-1")
    }

    /// Reuse settings: a run's config gives the same config back.
    func testReuseSettingsRoundTrip() {
        var d = Train.Draft()
        d.name = "qwen-faq"
        d.fromLibrary = false
        d.hfModel = "unsloth/Qwen3-4B"
        d.method = "lora"
        d.file = "faq.csv"
        d.lr = 0.0001
        d.rank = 32
        d.gguf = "q4_k_m"
        let back = Train.Draft(config: d.config, bases: [])
        XCTAssertEqual(back, d)
    }

    func testStateAndRuns() {
        let s = Demo.trainState
        XCTAssertTrue(s.controls)
        XCTAssertEqual(s.defaultNode, "gpu-2")
        XCTAssertEqual(s.current?.name, "llama-support")
        XCTAssertEqual(s.current?.title, "Training, step 84 of 230")
        XCTAssertEqual(s.current?.progress ?? 0, 84.0 / 230.0, accuracy: 0.001)
        XCTAssertEqual(s.current?.metrics.count, 84)
        XCTAssertEqual(s.finished.map(\.name), ["qwen-faq"])
        XCTAssertEqual(s.finished.first?.outputs.map(\.0), ["LoRA adapter", "Merged model (Library)"])
        XCTAssertEqual(s.title, "llama-support: 36%")
        XCTAssertEqual(Train.Draft.slug("unsloth/Llama 3.2!"), "llama-3.2")
    }

    func testPlanWords() {
        XCTAssertEqual(Demo.trainPlan.headline, "Ready to start")
        XCTAssertEqual(Demo.trainPlan.needGB, 9)
        let refused = Train.Plan(["plan": ["plan": "refused", "why": "studio: stop it first"]])
        XCTAssertTrue(refused.refused)
        XCTAssertEqual(TrainView.sentence("pauses x"), "Pauses x.")
        XCTAssertEqual(Train.duration(5400), "1 h 30 min")
    }
}
