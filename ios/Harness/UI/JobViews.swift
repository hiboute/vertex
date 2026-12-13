import SwiftUI

struct OpenJobAction {
    var open: (String) -> Void
    func callAsFunction(_ jobId: String) { open(jobId) }
}

private struct OpenJobKey: EnvironmentKey { static let defaultValue: OpenJobAction? = nil }

extension EnvironmentValues {
    var openJob: OpenJobAction? {
        get { self[OpenJobKey.self] }
        set { self[OpenJobKey.self] = newValue }
    }
}

/// Live output of one background job, with its status and a stop button.
struct JobOutputView: View {
    #if os(macOS)
    @Environment(\.macPageClose) private var pageClose
    #endif
    var controller: SessionController
    var jobId: String
    @State private var output = JobOutput()
    @State private var stream: MuxSocket.Stream?
    @State private var stopping = false
    @State private var follow = true

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollViewReader { proxy in
                ScrollView([.vertical, .horizontal]) {
                    VStack(alignment: .leading, spacing: 0) {
                        if output.lossy {
                            Text("Earlier output was dropped.").font(Typo.caption).foregroundStyle(Theme.codeSecondary).padding(.bottom, 6)
                        }
                        Text(output.text.isEmpty ? (output.job == nil ? "Connecting…" : "No output yet") : output.text)
                            .font(.scaled(size: 14, design: .monospaced))
                            .foregroundStyle(output.text.isEmpty ? Theme.codeSecondary : Theme.codeInk)
                            .fixedSize(horizontal: true, vertical: true)
                            .textSelection(.enabled)
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .background(Theme.codeBlock)
                .onChange(of: output.next) { _, _ in if follow { proxy.scrollTo("end", anchor: .bottomLeading) } }
            }
        }
        #if os(macOS)
        .macPageRail()
        #endif
        .navigationTitle("Job output").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Toggle("Follow output", isOn: $follow)
                    ShareLink(item: output.text, preview: SharePreview(output.job?.label ?? "Job output"))
                    Button("Copy output", systemImage: "doc.on.doc") { UIPasteboard.general.string = output.text }
                } label: { Image(systemName: "ellipsis.circle") }
                .accessibilityLabel("Output actions")
            }
        }
        .onAppear {
            stream = controller.followJob(jobId) { output.apply($0) }
        }
        .onDisappear { stream?.cancel(); stream = nil }
    }

    private var header: some View {
        HStack(alignment: .top, spacing: 10) {
            StatusDot(color: color, pulsing: output.job?.isRunning ?? true).padding(.top, 6)
            VStack(alignment: .leading, spacing: 2) {
                Text(output.job?.label ?? jobId).font(.scaled(size: 14, design: .monospaced)).lineLimit(3)
                Text(statusLine).font(Typo.caption).foregroundStyle(Theme.secondary)
            }
            Spacer()
            #if os(macOS)
            if pageClose != nil {
                Menu {
                    Toggle("Follow output", isOn: $follow)
                    ShareLink(item: output.text)
                    Button("Copy output", systemImage: "doc.on.doc") { UIPasteboard.general.string = output.text }
                } label: { Image(systemName: "ellipsis.circle") }
                .menuStyle(.borderlessButton).fixedSize().accessibilityLabel("Output actions")
            }
            #endif
            if output.job?.isRunning ?? false {
                Button(role: .destructive) {
                    stopping = true
                    Task { await controller.killJob(jobId) }
                } label: { Text(stopping ? "Stopping" : "Stop").frame(minWidth: 60, minHeight: 36) }
                .buttonStyle(.bordered)
                .disabled(stopping || output.job?.status == "stopping")
            }
        }
        .padding(12)
        .background(Theme.surface)
    }

    private var color: Color {
        switch output.job?.status {
        case "completed": Theme.success
        case "failed", "killed": Theme.danger
        case nil: Theme.hairline
        default: Theme.brand
        }
    }

    private var statusLine: String {
        guard let j = output.job else { return "Connecting" }
        var parts = [j.statusText]
        if let s = j.startedAt {
            let end = j.finishedAt ?? Date()
            parts.append(Duration.seconds(end.timeIntervalSince(s)).formatted(.units(allowed: [.hours, .minutes, .seconds], width: .narrow)))
        }
        return parts.joined(separator: " · ")
    }
}

/// A job opened from a tool row, in its own sheet.
struct JobSheet: View {
    var controller: SessionController
    var jobId: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            JobOutputView(controller: controller, jobId: jobId)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
        }
    }
}
