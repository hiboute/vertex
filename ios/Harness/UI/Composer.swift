import PhotosUI
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

/// The floating composer: attach, text, permission chip, send or stop.
struct Composer: View {
    typealias Attachment = SessionController.Attachment

    @Binding var text: String
    @Binding var attachments: [Attachment]
    var placeholder: String
    var running: Bool
    var permission: String?
    var commands: [SlashCommand] = []
    /// True in a session (its command catalog drives the + menu); false on the new-session screen.
    var inSession = false
    /// The + menu rows the composer does not handle itself (run, permission, model, export).
    var onCommand: ((CommandRow.Action) -> Void)?
    var onSend: (_ steer: Bool) -> Void
    var onStop: () -> Void
    /// The Mac card's bottom row: the model and permission menus (tapping them asks
    /// for `.model` / `.permission`). Unused on the phone.
    var modelLabel: String? = nil
    var permissionLabel: String? = nil
    /// The Mac's anchored menus under the chips (no sheet): the current model
    /// and effort, and what a pick does. Without them the chips ask `onCommand`.
    var currentModel: ModelChoice? = nil
    var currentEffort: String? = nil
    var onPermissionPick: ((String) -> Void)? = nil
    var onModelPick: ((ModelChoice, String?) -> Void)? = nil
    /// The Mac's @ mentions: the files of the session's workspace (nil: none
    /// offered). Unused on the phone.
    var mentions: MentionSource? = nil
    /// A project chat with talk mode: starts the voice conversation, or goes back to its bar.
    var onVoice: (() -> Void)? = nil
    var voiceLive = false
    @State private var showPermissionMenu = false
    @State private var showModelMenu = false

    #if os(macOS)
    /// The highlighted row of the @ list, and the text Esc closed it on.
    @State private var mentionPick = 0
    @State private var mentionDismissed: String?
    /// The same for the slash command list.
    @State private var commandPick = 0
    @State private var commandDismissed: String?
    /// ⌘V of a picture or of copied files while the field has focus.
    @State private var paste = ComposerPaste()
    #endif
    #if os(iOS)
    @Environment(\.padLayout) private var pad
    #endif
    /// Talk: live dictation into the field (the phone's microphone when there is
    /// nothing to send; on the Mac, a microphone before the send button).
    @State private var dictation = Dictation()
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var showPhotos = false
    @State private var showFiles = false
    @State private var showCamera = false
    @State private var showMenu = false
    @State private var picked: CommandRow.Action?
    @FocusState private var focused: Bool

    private var canSend: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty }

    var body: some View {
        Group {
            #if os(macOS)
            macCard
            #else
            phoneBar
            #endif
        }
        #if os(macOS)
        .onChange(of: showMenu) { _, open in if !open { performPicked() } }
        .onChange(of: focused) { _, now in paste.active = now }
        .onAppear {
            let files = $attachments
            paste.add = { files.wrappedValue += $0 }
            paste.count = { files.wrappedValue.count }
            paste.active = focused
            paste.start()
            focusField()
        }
        .onDisappear { paste.stop() }
        // Dropped on the card around the field: Finder files, or a picture from another app.
        .onDrop(of: [.fileURL, .image], isTargeted: nil) { providers in
            dropped(providers)
            return true
        }
        .onChange(of: text) { old, new in
            // A file dropped on the field arrives as its path: attach the file instead.
            if let drop = ComposerDrop.droppedFiles(old: old, new: new) {
                text = drop.text
                attachments += ComposerDrop.attachments(for: drop.urls)
                return
            }
            if Mentions.query(in: old) != Mentions.query(in: new) { mentionPick = 0 }
            if mentionQuery != nil { mentions?.loadIfNeeded() }
            if text.hasPrefix("/") { commandPick = 0 } else { commandDismissed = nil }
        }
        #else
        .sheet(isPresented: $showMenu, onDismiss: performPicked) {
            CommandMenuSheet(rows: CommandMenu.rows(commands: commands, session: inSession, camera: CameraPicker.isAvailable)) {
                picked = $0; showMenu = false
            }
        }
        #endif
        .photosPicker(isPresented: $showPhotos, selection: $photoItems, maxSelectionCount: 6, matching: .images)
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            Task { await loadPhotos(items); photoItems = [] }
        }
        #if os(iOS)
        .fullScreenCover(isPresented: $showCamera) {
            CameraPicker { image in
                if let data = image.jpegData(compressionQuality: 0.95), let jpeg = ImageResize.jpeg(data, maxSide: 2048) {
                    attachments.append(.init(name: "camera-\(attachments.count + 1).jpg", data: jpeg, kind: .image(mediaType: "image/jpeg")))
                }
            }
            .ignoresSafeArea()
        }
        #endif
        .onDisappear { dictation.stop() }
        .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { loadFiles(urls) }
        }
    }

    private var phoneBar: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            if !matchingCommands.isEmpty { commandList }
            if !attachments.isEmpty { attachmentStrip }
            // One row: attach, the text, send or stop. It grows upward as text wraps.
            HStack(alignment: .bottom, spacing: Space.s) {
                Button { UIApplication.dismissKeyboard(); showMenu = true } label: {
                    Image(systemName: "plus").font(.scaled(size: Size.iconGlyph, weight: .regular))
                        .frame(width: Size.composerButton, height: Size.composerButton)
                        .background(Theme.sunken, in: Circle())
                }
                .foregroundStyle(Theme.ink)
                .accessibilityIdentifier("composer.plus")
                .accessibilityLabel("Add files or run commands")

                TextField(placeholder, text: $text, axis: .vertical)
                    .font(Typo.body)
                    .lineLimit(1...8)
                    .focused($focused)
                    #if os(macOS)
                    .textFieldStyle(.plain)
                    .padding(.vertical, (Size.composerButton - 17) / 2)
                    #else
                    .padding(.vertical, (Size.composerButton - 22) / 2)
                    // An iPad hardware keyboard: Return sends, Shift-Return starts a new line.
                    .onKeyPress(.return, phases: .down) { press in
                        guard pad, !press.modifiers.contains(.shift), canSend else { return .ignored }
                        stopTalking(); Haptics.send(); onSend(running && AppPrefs.steerWhileBusy)
                        return .handled
                    }
                    #endif
                    .frame(minHeight: Size.composerButton)
                    .accessibilityIdentifier("composer.field")

                if permission == "danger-full-access" {
                    // Full access stays visible while typing; the rest is in the + menu.
                    Image(systemName: "exclamationmark.shield").foregroundStyle(Theme.warnText)
                        .frame(height: Size.composerButton)
                        .accessibilityLabel("Full access")
                }
                trailingButton
            }
            #if os(macOS)
            .buttonStyle(.plain)
            #endif
        }
        #if os(macOS)
        // A card in the content column, as Mac chat apps: radius 12, hairline, no float shadow.
        .padding(Space.s)
        .frame(minHeight: Size.composerHeight)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .frame(maxWidth: MacLayout.column)
        .padding(.horizontal, Space.xl)
        .padding(.bottom, Space.l)
        .frame(maxWidth: .infinity)
        #else
        .padding(.horizontal, (Size.composerHeight - Size.composerButton) / 2)
        .padding(.vertical, (Size.composerHeight - Size.composerButton) / 2)
        .frame(minHeight: Size.composerHeight)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Size.composerHeight / 2, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Size.composerHeight / 2, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .shadow(color: .black.opacity(0.08), radius: 14, y: 4)
        .padding(.horizontal, Space.l)
        .padding(.bottom, Space.s)
        #endif
    }

    #if os(macOS)
    /// The web composer's field on top, then
    /// attach, the permission preset, the model and a rounded send button.
    private var macCard: some View {
        VStack(alignment: .leading, spacing: 6) {
            if !matchingCommands.isEmpty { commandList }
            if showMentionList { mentionList }
            if !attachments.isEmpty { attachmentStrip }
            TextField(placeholder, text: $text, axis: .vertical)
                .textFieldStyle(.plain)
                .font(.ui(size: 14 * AppPrefs.contentScale))
                .lineLimit(1...10)
                .focused($focused)
                .padding(.horizontal, 6).padding(.top, 6).padding(.bottom, 4)
                .frame(minHeight: 40, alignment: .topLeading)
                // The @ and / lists: arrows move, Return or Tab picks, Esc closes them.
                // Keys that an input method is composing with stay with it.
                .onKeyPress(.downArrow) { composing ? .ignored : movePick(1) }
                .onKeyPress(.upArrow) { composing ? .ignored : movePick(-1) }
                .onKeyPress(.tab) { !composing && (acceptMention() || acceptCommand()) ? .handled : .ignored }
                .onKeyPress(.return, phases: .down) { press in
                    guard !composing else { return .ignored }
                    // Shift-Return starts a new line, as on the web.
                    if press.modifiers.contains(.shift) { return newLine() }
                    guard press.modifiers.isEmpty, acceptMention() || completeCommand() else { return .ignored }
                    return .handled
                }
                .onKeyPress(.escape) {
                    guard !composing else { return .ignored }
                    if showMentionList { mentionDismissed = text; return .handled }
                    if !matchingCommands.isEmpty { commandDismissed = text; return .handled }
                    return .ignored
                }
                .onSubmit {
                    if acceptMention() || completeCommand() { return }
                    if canSend { stopTalking(); onSend(running && AppPrefs.steerWhileBusy) }
                }
                .accessibilityIdentifier("composer.field")
            HStack(spacing: 6) {
                Button { showMenu = true } label: {
                    Image(systemName: "plus").font(.ui(size: 13, weight: .medium))
                        .frame(width: 28, height: 28)
                        .overlay(Circle().stroke(Theme.hairline, lineWidth: 1))
                        .contentShape(Circle())
                }
                .help("Add files or run commands")
                .accessibilityIdentifier("composer.plus")
                // Anchored to the +, opening above it, as Claude's menu.
                .popover(isPresented: $showMenu, attachmentAnchor: .rect(.bounds), arrowEdge: .top) {
                    MacCommandMenu(rows: CommandMenu.rows(commands: commands, session: inSession, camera: CameraPicker.isAvailable)) {
                        picked = $0; showMenu = false
                    }
                }
                if let permissionLabel {
                    chip(permissionLabel, icon: permission == "danger-full-access" ? "exclamationmark.shield" : "lock.shield",
                         tone: permission == "danger-full-access" ? Theme.warnText : Theme.secondary) {
                        if onPermissionPick != nil { showPermissionMenu.toggle() } else { onCommand?(.permission) }
                    }
                    .help("Permissions")
                    .popover(isPresented: $showPermissionMenu, arrowEdge: .top) {
                        PermissionMenu(current: permission ?? "") { onPermissionPick?($0); showPermissionMenu = false }
                    }
                }
                Spacer(minLength: 0)
                if let modelLabel {
                    chip(modelLabel, icon: nil, tone: Theme.secondary) {
                        if onModelPick != nil { showModelMenu.toggle() } else { onCommand?(.model) }
                    }
                    .help("Model and effort")
                    .popover(isPresented: $showModelMenu, arrowEdge: .top) {
                        ModelMenu(current: currentModel, effort: currentEffort) { onModelPick?($0, $1); showModelMenu = false }
                    }
                }
                macMic
                if let onVoice { TalkButton(live: voiceLive, size: 30) { stopTalking(); onVoice() } }
                macSend
            }
        }
        .buttonStyle(.plain)
        .foregroundStyle(Theme.ink)
        .padding(10)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.panel, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.panel, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .shadow(color: .black.opacity(0.06), radius: 12, y: 4)
        .frame(maxWidth: MacLayout.column)
        .padding(.horizontal, Space.xl)
        .padding(.bottom, Space.l)
        .frame(maxWidth: .infinity)
        // The transcript fades out behind the floating card.
        .background(alignment: .top) {
            LinearGradient(colors: [Theme.bg.opacity(0), Theme.bg], startPoint: .top, endPoint: .bottom)
                .frame(height: 28).offset(y: -28).allowsHitTesting(false)
        }
    }

    /// True while an input method (Japanese, Chinese, accents) holds marked
    /// text in the focused field: its arrows and Return belong to the IME.
    private var composing: Bool {
        (NSApp.keyWindow?.firstResponder as? NSTextView)?.hasMarkedText() ?? false
    }

    private func chip(_ title: String, icon: String?, tone: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 4) {
                if let icon { Image(systemName: icon).font(.ui(size: 11)) }
                Text(title).font(.ui(size: 12)).lineLimit(1)
                Image(systemName: "chevron.down").font(.ui(size: 8, weight: .semibold))
            }
            .foregroundStyle(tone)
            .padding(.horizontal, 8).frame(height: 28)
            .contentShape(Rectangle())
        }
    }

    /// Talk, as the Claude desktop app's microphone before send: click to talk,
    /// click again to stop. The words go into the field as they are recognized,
    /// after what was typed (the same engine as the iPhone).
    private var macMic: some View {
        Button {
            dictation.toggle(current: text) { text = $0 }
        } label: {
            ZStack {
                if dictation.isListening {
                    Circle().fill(Theme.brand.opacity(0.25))
                        .scaleEffect(1 + 0.35 * dictation.level)
                        .animation(.easeOut(duration: 0.12), value: dictation.level)
                }
                Image(systemName: dictation.isListening ? "stop.fill" : "mic")
                    .font(.ui(size: dictation.isListening ? 11 : 13, weight: .medium))
                    .foregroundStyle(dictation.isListening ? Color.white : Theme.secondary)
                    .frame(width: 28, height: 28)
                    .background(dictation.isListening ? Theme.brand : Color.clear, in: Circle())
            }
            .frame(width: 30, height: 30)
            .contentShape(Circle())
        }
        .help(dictation.isListening ? "Stop talking" : "Talk")
        .accessibilityLabel(dictation.isListening ? "Stop talking" : "Talk")
        .accessibilityIdentifier("composer.talk")
        .alert("Talk", isPresented: Binding(
            get: { if case .denied = dictation.state { return true } else { return false } },
            set: { if !$0 { dictation.clearError() } }
        )) {
            Button("OK", role: .cancel) { dictation.clearError() }
        } message: {
            if case .denied(let why) = dictation.state { Text(why) }
        }
    }

    @ViewBuilder private var macSend: some View {
        if running && !canSend {
            Button(action: onStop) {
                RoundedRectangle(cornerRadius: 2).fill(.white).frame(width: 10, height: 10)
                    .frame(width: 30, height: 30)
                    .background(Theme.brand, in: Circle())
            }
            .help("Stop (⌘.)").accessibilityLabel("Stop")
            .keyboardShortcut(".", modifiers: .command)
        } else {
            // A click and Return send the busy default (Settings > General);
            // ⌘↩ does the other one, as on the web.
            Button { stopTalking(); onSend(running && AppPrefs.steerWhileBusy) } label: {
                // The web's send: a DeepSeek-blue circle, paler until there is something to send.
                Image(systemName: "arrow.up").font(.ui(size: 13, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: 30, height: 30)
                    .background(Theme.brand.opacity(canSend ? 1 : 0.4), in: Circle())
            }
            .background {
                Button("") { stopTalking(); onSend(running && !AppPrefs.steerWhileBusy) }
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(!canSend)
                    .opacity(0)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
            .disabled(!canSend)
            .help(running ? (AppPrefs.steerWhileBusy ? "Steer now; ⌘↩ queues for next turn" : "Queue for next turn; ⌘↩ steers now") : "Send (⌘↩)")
            .accessibilityIdentifier("composer.send")
            .contextMenu {
                if running {
                    Button("Steer now", systemImage: "arrow.turn.down.right") { stopTalking(); onSend(true) }
                    Button("Queue for next turn", systemImage: "text.append") { stopTalking(); onSend(false) }
                }
            }
        }
    }

    // MARK: @ mentions

    /// The text after the `@` that ends the field, while the list is offered.
    private var mentionQuery: String? {
        guard mentions != nil, text != mentionDismissed else { return nil }
        return Mentions.query(in: text)
    }

    private var matchingMentions: [String] {
        guard let q = mentionQuery, let mentions else { return [] }
        return Mentions.rank(mentions.files, query: q)
    }

    private var showMentionList: Bool {
        guard mentionQuery != nil, let mentions else { return false }
        return mentions.loading || !matchingMentions.isEmpty
    }

    /// The caret in the field as the composer appears (a chat opens, a request was answered),
    /// unless the person is typing somewhere else.
    private func focusField() {
        Task { @MainActor in
            // After the view that was there has gone, with its field.
            try? await Task.sleep(for: .milliseconds(50))
            if !(NSApp.keyWindow?.firstResponder is NSText) { focused = true }
        }
    }

    private func newLine() -> KeyPress.Result {
        if let field = NSApp.keyWindow?.firstResponder as? NSTextView {
            field.insertNewlineIgnoringFieldEditor(nil)
        } else {
            // Never let it go on as a plain Return, which sends.
            text += "\n"
        }
        return .handled
    }

    private func movePick(_ by: Int) -> KeyPress.Result {
        if moveMention(by) == .handled { return .handled }
        let n = matchingCommands.count
        guard n > 0 else { return .ignored }
        commandPick = ((commandPick + by) % n + n) % n
        return .handled
    }

    /// Put the highlighted command in the field; false when no list is shown.
    private func acceptCommand() -> Bool {
        let rows = matchingCommands
        guard !rows.isEmpty else { return false }
        pickCommand(rows[min(max(commandPick, 0), rows.count - 1)])
        return true
    }

    /// Return completes an unfinished command; one typed in full is sent as it is.
    private func completeCommand() -> Bool {
        let rows = matchingCommands
        guard !rows.isEmpty else { return false }
        let c = rows[min(max(commandPick, 0), rows.count - 1)]
        return text == "/" + c.name ? false : acceptCommand()
    }

    private func moveMention(_ by: Int) -> KeyPress.Result {
        let n = matchingMentions.count
        guard n > 0 else { return .ignored }
        mentionPick = ((mentionPick + by) % n + n) % n
        return .handled
    }

    /// Put the highlighted file in the field; false when no list is shown.
    private func acceptMention() -> Bool {
        let rows = matchingMentions
        guard !rows.isEmpty else { return false }
        pickMention(rows[min(max(mentionPick, 0), rows.count - 1)])
        return true
    }

    private func pickMention(_ path: String) {
        text = Mentions.insert(path, into: text)
        mentionPick = 0
        focused = true
    }

    /// Mirrors the slash command list: the file name, then its folder in grey.
    private var mentionList: some View {
        let rows = matchingMentions
        return VStack(alignment: .leading, spacing: 0) {
            if rows.isEmpty {
                Text("Listing the workspace files…").font(.ui(size: 12)).foregroundStyle(Theme.tertiary)
                    .padding(.horizontal, 6).frame(minHeight: 28)
            }
            ForEach(Array(rows.enumerated()), id: \.element) { i, path in
                Button { pickMention(path) } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "doc").font(.ui(size: 12)).foregroundStyle(Theme.tertiary)
                        Text((path as NSString).lastPathComponent).font(.ui(size: 13, weight: .medium)).lineLimit(1)
                        let folder = (path as NSString).deletingLastPathComponent
                        if !folder.isEmpty {
                            Text(folder).font(.ui(size: 11)).foregroundStyle(Theme.tertiary)
                                .lineLimit(1).truncationMode(.head)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 6).frame(minHeight: 28)
                    .background(i == mentionPick ? Theme.sunken : Color.clear, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                    .contentShape(Rectangle())
                }
                .foregroundStyle(Theme.ink)
                .accessibilityLabel("Mention \(path)")
            }
        }
        .accessibilityIdentifier("composer.mentions")
    }
    #endif

    /// Runs after the menu sheet is gone, so pickers and other sheets can present.
    private func performPicked() {
        guard let action = picked else { return }
        picked = nil
        switch action {
        case .pickFiles: showFiles = true
        case .pickPhotos: showPhotos = true
        case .camera: showCamera = true
        case .insert(let prefix): text = prefix; focused = true
        default: onCommand?(action)
        }
    }

    @ViewBuilder private var trailingButton: some View {
        #if os(iOS)
        if dictation.isListening || (!canSend && !running) {
            micButton
        } else {
            sendOrStop
        }
        // As the Claude app: where send would be while there is nothing to send.
        if let onVoice, !canSend, !dictation.isListening {
            TalkButton(live: voiceLive) { stopTalking(); UIApplication.dismissKeyboard(); onVoice() }
        }
        #else
        sendOrStop
        #endif
    }

    #if os(iOS)
    /// The Claude app's microphone: tap to talk, tap again to stop. The words
    /// go into the field as they are recognized, after what was typed.
    private var micButton: some View {
        Button {
            dictation.toggle(current: text) { text = $0 }
        } label: {
            ZStack {
                if dictation.isListening {
                    Circle().fill(Theme.brand.opacity(0.25))
                        .scaleEffect(1 + 0.35 * dictation.level)
                        .animation(.easeOut(duration: 0.12), value: dictation.level)
                }
                Image(systemName: dictation.isListening ? "stop.fill" : "mic")
                    .font(.scaled(size: dictation.isListening ? 13 : Size.iconGlyph, weight: .semibold))
                    .foregroundStyle(dictation.isListening ? .white : Theme.ink)
                    .frame(width: Size.composerButton, height: Size.composerButton)
                    .background(dictation.isListening ? Theme.brand : Theme.sunken, in: Circle())
            }
            .frame(width: Size.composerButton, height: Size.composerButton)
        }
        .accessibilityLabel(dictation.isListening ? "Stop talking" : "Talk")
        .accessibilityIdentifier("composer.talk")
        .alert("Talk", isPresented: Binding(
            get: { if case .denied = dictation.state { return true } else { return false } },
            set: { if !$0 { dictation.clearError() } }
        )) {
            Button("OK", role: .cancel) { dictation.clearError() }
        } message: {
            if case .denied(let why) = dictation.state { Text(why) }
        }
    }
    #endif

    private func stopTalking() {
        dictation.stop()
    }

    @ViewBuilder private var sendOrStop: some View {
        if running && !canSend {
            Button { Haptics.stop(); onStop() } label: {
                RoundedRectangle(cornerRadius: 2.5).fill(.white).frame(width: 12, height: 12)
                    .frame(width: Size.composerButton, height: Size.composerButton).background(Theme.brand, in: Circle())
            }
            .accessibilityLabel("Stop")
            .keyboardShortcut(".", modifiers: .command)
        } else {
            // Settings > General > Send behavior while busy: the tap does that, the menu has the other.
            Button { stopTalking(); Haptics.send(); onSend(running && AppPrefs.steerWhileBusy) } label: {
                Image(systemName: "arrow.up").font(.scaled(size: Size.iconGlyph, weight: .semibold))
                    .foregroundStyle(canSend ? Theme.onAccent : Theme.caption)
                    .frame(width: Size.composerButton, height: Size.composerButton)
                    .background(canSend ? Theme.accent : Theme.sunken, in: Circle())
                    .animation(Motion.standard, value: canSend)
            }
            .disabled(!canSend)
            .keyboardShortcut(.return, modifiers: .command)
            .accessibilityLabel(running ? (AppPrefs.steerWhileBusy ? "Steer now" : "Queue message") : "Send")
            .accessibilityIdentifier("composer.send")
            .contextMenu {
                if running {
                    Button("Steer now", systemImage: "arrow.turn.down.right") { Haptics.send(); onSend(true) }
                    Button("Queue for next turn", systemImage: "text.append") { Haptics.send(); onSend(false) }
                }
            }
        }
    }

    // MARK: Slash commands

    private var matchingCommands: [SlashCommand] {
        guard text.hasPrefix("/"), !text.contains(where: \.isWhitespace) else { return [] }
        #if os(macOS)
        if text == commandDismissed { return [] }
        #endif
        let q = text.dropFirst().lowercased()
        return commands.filter { q.isEmpty || $0.name.lowercased().hasPrefix(q) }
    }

    private func pickCommand(_ c: SlashCommand) {
        text = "/\(c.name) "
        #if os(macOS)
        focused = true
        #endif
    }

    /// The rows on show: five on the phone; on the Mac eight, which follow the highlighted one.
    static func visible(_ count: Int, pick: Int, limit: Int) -> Range<Int> {
        let start = min(max(0, pick - limit + 1), max(0, count - limit))
        return start..<min(count, start + limit)
    }

    private var commandList: some View {
        let all = matchingCommands
        #if os(macOS)
        let pick = min(max(commandPick, 0), max(0, all.count - 1))
        let rows = Self.visible(all.count, pick: pick, limit: 8)
        #else
        let pick = -1
        let rows = Self.visible(all.count, pick: 0, limit: 5)
        #endif
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(zip(rows, all[rows])), id: \.1.id) { i, c in
                Button { pickCommand(c) } label: {
                    HStack {
                        Text("/\(c.name)").font(.scaled(size: 15, weight: .medium, design: .monospaced))
                        Text(c.summary ?? "").font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
                        Spacer()
                    }
                    .padding(.horizontal, 6).frame(minHeight: 36)
                    .background(i == pick ? Theme.sunken : Color.clear, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                    .contentShape(Rectangle())
                }
                .foregroundStyle(Theme.ink)
            }
        }
    }

    // MARK: Attachments

    private var attachmentStrip: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(attachments) { a in
                    HStack(spacing: 6) {
                        if case .image = a.kind {
                            AttachmentPreview(data: a.data)
                        } else {
                            Image(systemName: "doc").frame(width: 32, height: 32)
                        }
                        Text(a.name).font(Typo.footnote).lineLimit(1).frame(maxWidth: 120)
                        Button { attachments.removeAll { $0.id == a.id } } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.secondary)
                        }
                        .accessibilityLabel("Remove \(a.name)")
                    }
                    .padding(4).padding(.trailing, 4)
                    .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                }
            }
        }
        .scrollIndicators(.hidden)
    }

    private func loadPhotos(_ items: [PhotosPickerItem]) async {
        for (n, item) in items.enumerated() {
            guard let data = try? await item.loadTransferable(type: Data.self),
                  let jpeg = ImageResize.jpeg(data, maxSide: 2048) else { continue }
            attachments.append(.init(name: "photo-\(n + 1).jpg", data: jpeg, kind: .image(mediaType: "image/jpeg")))
        }
    }

    #if os(macOS)
    /// Load what was dropped on the card: files by their URL, else the picture's bytes.
    private func dropped(_ providers: [NSItemProvider]) {
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                _ = provider.loadObject(ofClass: URL.self) { url, _ in
                    guard let url else { return }
                    let found = ComposerDrop.attachments(for: [url])
                    Task { @MainActor in attachments += found }
                }
            } else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
                    guard let data, let rep = NSBitmapImageRep(data: data),
                          let png = rep.representation(using: .png, properties: [:]) else { return }
                    Task { @MainActor in
                        attachments.append(.init(name: "dropped-\(attachments.count + 1).png", data: png, kind: .image(mediaType: "image/png")))
                    }
                }
            }
        }
    }
    #endif

    private func loadFiles(_ urls: [URL]) {
        #if os(macOS)
        attachments += ComposerDrop.attachments(for: urls)
        #else
        for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else { continue }
            let type = UTType(filenameExtension: url.pathExtension)
            let imageTypes: [UTType: String] = [.png: "image/png", .jpeg: "image/jpeg", .gif: "image/gif", .webP: "image/webp"]
            if let t = type, let mt = imageTypes[t] {
                attachments.append(.init(name: url.lastPathComponent, data: data, kind: .image(mediaType: mt)))
            } else {
                attachments.append(.init(name: url.lastPathComponent, data: data, kind: .file))
            }
        }
        #endif
    }
}

/// The + menu, laid out as the web popover: Add, then Commands; icon, title, subtitle.
struct CommandMenuSheet: View {
    var rows: [CommandRow]
    var pick: (CommandRow.Action) -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.xs) {
                ForEach([CommandRow.Section.add, .commands], id: \.self) { section in
                    let items = rows.filter { $0.section == section }
                    if !items.isEmpty {
                        SectionHeader(title: section.rawValue).padding(.horizontal, Space.m).padding(.top, Space.s)
                        ForEach(items) { r in
                            Button { Haptics.tap(); pick(r.action) } label: { row(r) }
                                .foregroundStyle(Theme.ink)
                                .disabled(r.disabledReason != nil)
                                .opacity(r.disabledReason != nil ? 0.45 : 1)
                                .accessibilityIdentifier("menu.\(r.id)")
                        }
                    }
                }
            }
            .padding(.horizontal, Space.l).padding(.vertical, Space.l)
        }
        .background(Theme.surface.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private func row(_ r: CommandRow) -> some View {
        HStack(spacing: Space.m) {
            Group {
                if let icon = r.icon { Image(systemName: icon) } else { Text("/").font(.scaled(size: 17, weight: .semibold, design: .monospaced)) }
            }
            .font(.scaled(size: 17, weight: .regular))
            .frame(width: 36, height: 36)
            .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(r.title).font(Typo.bodyStrong)
                if let sub = r.disabledReason ?? r.subtitle, !sub.isEmpty {
                    Text(sub).font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Space.m).frame(minHeight: Size.rowHeight + 4)
        .contentShape(Rectangle())
    }
}

#if os(macOS)
/// The Mac's + menu, as Claude's: small grey section headers, plain rows
/// (icon and title, a grey line only where it helps), a hover highlight.
struct MacCommandMenu: View {
    var rows: [CommandRow]
    var pick: (CommandRow.Action) -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array([CommandRow.Section.add, .commands].enumerated()), id: \.offset) { i, section in
                    let items = rows.filter { $0.section == section }
                    if !items.isEmpty {
                        if i > 0 { PopoverDivider() }
                        PopoverHeader(text: section.rawValue)
                        ForEach(items) { r in
                            PopoverRow(action: { pick(r.action) }) { row(r) }
                                .disabled(r.disabledReason != nil)
                                .opacity(r.disabledReason != nil ? 0.45 : 1)
                                .help(r.disabledReason ?? r.subtitle ?? "")
                                .accessibilityIdentifier("menu.\(r.id)")
                        }
                    }
                }
            }
            .padding(.vertical, 6)
        }
        .scrollIndicators(.never)
        .frame(width: 280)
        .frame(maxHeight: 440)
        .fixedSize(horizontal: false, vertical: true)
        .background(Theme.surface)
        .foregroundStyle(Theme.ink)
    }

    private func row(_ r: CommandRow) -> some View {
        HStack(spacing: 9) {
            Group {
                if let icon = r.icon { Image(systemName: icon) } else { Text("/").font(.system(size: 13, weight: .semibold, design: .monospaced)) }
            }
            .font(.ui(size: 13)).foregroundStyle(Theme.secondary).frame(width: 18)
            VStack(alignment: .leading, spacing: 1) {
                Text(r.title).font(.ui(size: 13)).lineLimit(1)
                if let why = r.disabledReason { Text(why).font(.ui(size: 11)).foregroundStyle(Theme.tertiary).lineLimit(1) }
            }
            Spacer(minLength: 0)
        }
    }
}
#endif

#if os(macOS)
/// The permissions chip's menu, as Claude's: each mode with a grey line, a check
/// on the current one, applied on click.
struct PermissionMenu: View {
    var current: String
    var pick: (String) -> Void
    @Environment(HarnessStore.self) private var store

    static func summary(_ id: String) -> String {
        switch id {
        case "read-only": "Reads files; asks before any change"
        case "workspace-write": "Edits the workspace; asks outside it"
        case "danger-full-access": "Runs anything without asking"
        case "auto": "Decides when to ask"
        default: ""
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            PopoverHeader(text: "Permissions")
            ForEach(store.presets) { p in
                PopoverRow(action: { pick(p.id) }) {
                    HStack(spacing: 9) {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(p.name).font(.ui(size: 13))
                                .foregroundStyle(p.id == "danger-full-access" ? Theme.warnText : Theme.ink)
                            let line = p.description.flatMap { $0.isEmpty ? nil : $0 } ?? Self.summary(p.id)
                            if !line.isEmpty { Text(line).font(.ui(size: 11)).foregroundStyle(Theme.tertiary).lineLimit(1) }
                        }
                        Spacer(minLength: 8)
                        if p.id == current { Image(systemName: "checkmark").font(.ui(size: 12, weight: .semibold)).foregroundStyle(Theme.brand) }
                    }
                }
            }
        }
        .padding(.vertical, 6)
        .frame(width: 290)
        .background(Theme.surface)
        .foregroundStyle(Theme.ink)
    }
}

/// The model chip's menu: the models (name, grey group, check), then the
/// current model's reasoning efforts; a click applies it.
struct ModelMenu: View {
    var current: ModelChoice?
    var effort: String?
    var pick: (ModelChoice, String?) -> Void
    @Environment(HarnessStore.self) private var store

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                PopoverHeader(text: "Model")
                ForEach(store.models) { m in
                    PopoverRow(action: {
                        pick(m, m.efforts.contains { $0.id == effort } ? effort : m.fallbackEffort)
                    }) {
                        HStack(spacing: 9) {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(m.name).font(.ui(size: 13)).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                                Text(m.groupName).font(.ui(size: 11)).foregroundStyle(Theme.tertiary).lineLimit(1)
                            }
                            Spacer(minLength: 8)
                            if m.id == current?.id { Image(systemName: "checkmark").font(.ui(size: 12, weight: .semibold)).foregroundStyle(Theme.brand) }
                        }
                    }
                }
                if let current, !current.efforts.isEmpty {
                    PopoverDivider()
                    PopoverHeader(text: "Reasoning effort")
                    ForEach(current.efforts) { e in
                        PopoverRow(action: { pick(current, e.id) }) {
                            HStack {
                                Text(ModelSheet.titled(e.name)).font(.ui(size: 13))
                                Spacer(minLength: 8)
                                if e.id == (effort ?? current.fallbackEffort) {
                                    Image(systemName: "checkmark").font(.ui(size: 12, weight: .semibold)).foregroundStyle(Theme.brand)
                                }
                            }
                        }
                    }
                }
            }
            .padding(.vertical, 6)
        }
        .scrollIndicators(.never)
        .frame(width: 340)
        .frame(maxHeight: 480)
        .fixedSize(horizontal: false, vertical: true)
        .background(Theme.surface)
        .foregroundStyle(Theme.ink)
    }
}
#endif

/// A picked picture in the composer's strip, decoded once and small.
private struct AttachmentPreview: View {
    var data: Data
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image { Image(uiImage: image).resizable().scaledToFill() } else { Theme.sunken }
        }
        .frame(width: 32, height: 32)
        .clipShape(RoundedRectangle(cornerRadius: Radius.sm))
        .task { image = await ImageResize.thumbnail(data, maxSide: 96) }
    }
}

enum ImageResize {
    /// A small picture for a tile, decoded away from the main actor.
    static func thumbnail(_ data: Data, maxSide: Int) async -> UIImage? {
        let cg = await Task.detached(priority: .userInitiated) { () -> CGImage? in
            guard let src = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
            let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                         kCGImageSourceCreateThumbnailWithTransform: true,
                                         kCGImageSourceThumbnailMaxPixelSize: maxSide]
            return CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary)
        }.value
        #if os(macOS)
        return cg.map { NSImage(cgImage: $0, size: NSSize(width: $0.width, height: $0.height)) }
        #else
        return cg.map { UIImage(cgImage: $0) }
        #endif
    }

    /// Re-encode as JPEG (dsh accepts png, jpeg, webp, gif; HEIC is not on the list).
    static func jpeg(_ data: Data, maxSide: CGFloat) -> Data? {
        #if os(macOS)
        // ImageIO: decode, apply the EXIF orientation, downscale and re-encode.
        guard let src = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                     kCGImageSourceCreateThumbnailWithTransform: true,
                                     kCGImageSourceThumbnailMaxPixelSize: Int(maxSide)]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, "public.jpeg" as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, cg, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        return CGImageDestinationFinalize(dest) ? out as Data : nil
        #else
        guard let img = UIImage(data: data) else { return nil }
        let scale = min(1, maxSide / max(img.size.width, img.size.height))
        let size = CGSize(width: img.size.width * scale, height: img.size.height * scale)
        let fmt = UIGraphicsImageRendererFormat.default()
        fmt.scale = 1
        let out = UIGraphicsImageRenderer(size: size, format: fmt).image { _ in img.draw(in: CGRect(origin: .zero, size: size)) }
        return out.jpegData(compressionQuality: 0.85)
        #endif
    }
}

#if os(macOS)
/// No camera capture on the Mac: the menu hides the row.
enum CameraPicker { static var isAvailable: Bool { false } }
#else
/// The system camera, for one photo.
struct CameraPicker: UIViewControllerRepresentable {
    var onPick: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    static var isAvailable: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let c = UIImagePickerController()
        c.sourceType = .camera
        c.delegate = context.coordinator
        return c
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let parent: CameraPicker
        init(_ parent: CameraPicker) { self.parent = parent }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let img = info[.originalImage] as? UIImage { parent.onPick(img) }
            parent.dismiss()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { parent.dismiss() }
    }
}
#endif
