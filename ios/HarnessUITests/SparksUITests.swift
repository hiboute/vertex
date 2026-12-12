import XCTest

/// The Sparks screen (the model hub) on the offline demo: Discover and Download,
/// On Device with its typed-confirm Delete, and Sparks & activity with the DGX
/// console's full recipes (signed in) and without (the proxy view with its sign-in row).
final class SparksUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws { continueAfterFailure = false }

    private func launch(signedIn: Bool = true, screen: String = "sparks") {
        app = XCUIApplication()
        app.launchArguments = ["-HarnessDemo", "YES", "-HarnessDemoScreen", screen, "-askedNotifications", "YES",
                               "-HarnessDemoDGX", signedIn ? "YES" : "NO"]
        app.launch()
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    private func tap(_ e: XCUIElement, _ t: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) {
        let ok = expectation(for: NSPredicate(format: "exists == true AND hittable == true"), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter.wait(for: [ok], timeout: t), .completed, "Not hittable: \(e)", file: file, line: line)
        e.tap()
    }

    private func openRecipes() {
        tap(app.buttons["Sparks & activity"])
        XCTAssertTrue(app.staticTexts["gpu-1"].waitForExistence(timeout: 10))
        // Recipes come after the cards and Activity.
        for _ in 0..<5 where !(app.buttons["dgx.recipe.menu.jev-32b"].exists && app.buttons["dgx.recipe.menu.jev-32b"].isHittable)
            && !(app.buttons["sparks.dgxSignIn"].exists && app.buttons["sparks.dgxSignIn"].isHittable) {
            app.swipeUp()
        }
    }

    func testDiscoverDownloadsOneQuant() {
        launch()
        tap(app.buttons["Discover"])
        let row = app.buttons["hub.row.unsloth/Qwen4-35B-A3B-GGUF"]
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        XCTAssertTrue(app.otherElements["sparks.chip.gpu-1"].exists || app.staticTexts["gpu-1"].exists)
        shot("sparks hub discover")
        tap(row)
        XCTAssertTrue(app.buttons["hub.download"].waitForExistence(timeout: 5))
        // The running download of this repo shows beside the button.
        XCTAssertTrue(app.staticTexts["Download unsloth/Qwen4-35B-A3B-GGUF (Q4_K_M)"].exists)
        shot("sparks hub model")
        XCTAssertFalse(app.buttons["hub.download"].isEnabled)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        tap(app.buttons["hub.row.Qwen/Qwen4-35B-A3B-FP8"])
        let download = app.buttons["hub.download"]
        XCTAssertTrue(download.waitForExistence(timeout: 5))
        XCTAssertTrue(download.isEnabled)
        tap(download)
        XCTAssertTrue(app.staticTexts["Downloading Qwen/Qwen4-35B-A3B-FP8."].waitForExistence(timeout: 5))
    }

    func testOnDeviceDeleteNeedsTheName() {
        launch()
        tap(app.buttons["On Device"])
        let row = app.buttons["device.row.Llama-3.3-70B-FP8"]
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        shot("sparks hub on device")
        tap(row)
        let delete = app.buttons["device.delete.gpu-1"]
        for _ in 0..<4 where !(delete.exists && delete.isHittable) { app.swipeUp() }
        tap(delete)
        let go = app.buttons["device.delete.go"]
        XCTAssertTrue(go.waitForExistence(timeout: 5))
        XCTAssertFalse(go.isEnabled)
        tap(app.buttons["device.delete.copyName"])
        XCTAssertTrue(go.isEnabled)
        shot("sparks hub delete")
        tap(go)
        XCTAssertTrue(app.staticTexts["Started: delete Llama-3.3-70B-FP8 from gpu-1."].waitForExistence(timeout: 5))
    }

    func testFullRecipesEditAndDuplicate() {
        launch()
        openRecipes()
        XCTAssertTrue(app.staticTexts["Serving now on gpu-1"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.otherElements["dgx.recipe.bench.jev-32b"].exists || app.staticTexts["41 tok/s, 1 at a time · 214 tok/s at 8 · 0.21 s first token"].exists)
        shot("sparks recipes full")
        for _ in 0..<4 where !app.staticTexts["Missing Qwen/Qwen3-235B-A22B-FP8 on gpu-2"].exists { app.swipeUp() }
        XCTAssertTrue(app.staticTexts["Missing Qwen/Qwen3-235B-A22B-FP8 on gpu-2"].exists)
        for _ in 0..<4 where !app.buttons["dgx.recipe.menu.jev-32b"].exists { app.swipeDown() }
        for _ in 0..<3 where !app.buttons["dgx.recipe.menu.jev-32b"].isHittable { app.swipeDown() }

        tap(app.buttons["dgx.recipe.menu.jev-32b"])
        tap(app.buttons["Edit…"])
        XCTAssertTrue(app.navigationBars["Edit JEV 32B (FP8)"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.textFields["dgx.editor.id"].value as? String, "jev-32b")
        shot("sparks recipe editor")
        tap(app.buttons["dgx.editor.save"])
        for _ in 0..<4 where !app.staticTexts["Recipe saved."].exists { app.swipeDown() }
        XCTAssertTrue(app.staticTexts["Recipe saved."].waitForExistence(timeout: 5))

        for _ in 0..<4 where !app.buttons["dgx.recipe.menu.jev-32b"].exists { app.swipeUp() }
        for _ in 0..<3 where !app.buttons["dgx.recipe.menu.jev-32b"].isHittable { app.swipeUp() }
        tap(app.buttons["dgx.recipe.menu.jev-32b"])
        tap(app.buttons["Duplicate"])
        XCTAssertTrue(app.navigationBars["Duplicate recipe"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.textFields["dgx.editor.id"].value as? String, "jev-32b-copy")
        app.navigationBars["Duplicate recipe"].buttons["Cancel"].tap()
        XCTAssertTrue(app.navigationBars["Duplicate recipe"].waitForNonExistence(timeout: 5))
    }

    func testRemoveAsksFirst() {
        launch()
        openRecipes()
        let menu = app.buttons["dgx.recipe.menu.jev-32b"]
        tap(menu)
        tap(app.buttons["Undo edits"])
        XCTAssertTrue(app.staticTexts["Undo edits to JEV 32B (FP8)?"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["It goes back to the version in presets.json."].exists)
        shot("sparks recipe remove")
        tap(app.buttons["Undo edits"].firstMatch)
        for _ in 0..<4 where !app.staticTexts["Reverted JEV 32B (FP8)."].exists { app.swipeDown() }
        XCTAssertTrue(app.staticTexts["Reverted JEV 32B (FP8)."].waitForExistence(timeout: 5))
    }

    func testSignedOutShowsSignInRow() {
        launch(signedIn: false)
        openRecipes()
        XCTAssertTrue(app.buttons["sparks.dgxSignIn"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.otherElements["sparks.recipe.jev-32b"].exists || app.staticTexts["JEV 32B (FP8)"].exists)
        shot("sparks recipes signed out")
    }

    func testSettingsHasDGXSection() {
        launch(signedIn: false, screen: "settings")
        let signIn = app.buttons["dgx.signIn"]
        for _ in 0..<6 where !signIn.exists { app.swipeUp() }
        XCTAssertTrue(signIn.waitForExistence(timeout: 5))
        XCTAssertTrue(app.secureTextFields["dgx.token"].exists)
        shot("settings dgx")
    }
}
