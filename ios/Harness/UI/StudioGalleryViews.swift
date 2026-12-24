import SwiftUI

/// The Studio page's queue rows, gallery tabs and test set, as the web page
/// (plugins/studio/client.js: `Queue`, `Gallery`, `Bench`).

/// The gallery's tabs as chips that scroll sideways (five tabs do not fit a phone's width).
struct StudioFilterChips: View {
    var counts: (Studio.Filter) -> Int
    @Binding var selection: String

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Space.xs) {
                ForEach(Studio.Filter.allCases) { f in
                    let on = f.rawValue == selection
                    Button { selection = f.rawValue } label: {
                        Text(f.title(counts(f))).font(on ? Typo.calloutStrong : Typo.callout)
                            .foregroundStyle(on ? Theme.ink : Theme.secondary)
                            .lineLimit(1)
                            .padding(.horizontal, Space.m).frame(minHeight: 32)
                            .background(on ? Theme.surface : Theme.sunken, in: Capsule())
                            .overlay(Capsule().strokeBorder(on ? Theme.hairline : .clear))
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                    .accessibilityIdentifier("studio.filter.\(f.rawValue)")
                }
            }
            .padding(.vertical, 1)
        }
    }
}

/// A queue row: the prompt, its model and state, and Cancel, Retry or Clear.
struct StudioQueueRow: View {
    var job: Studio.Job
    var cancel: () -> Void
    var retry: () -> Void
    var clear: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: Space.m) {
            Group {
                if let i = job.inputId {
                    StudioThumb(id: i, filename: i + ".jpg", kind: "image")
                } else {
                    Theme.sunken.overlay {
                        Image(systemName: job.kind == "video" ? "film" : "photo").foregroundStyle(Theme.secondary)
                    }
                }
            }
            .frame(width: 44, height: 44)
            .clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
            VStack(alignment: .leading, spacing: 3) {
                Text(job.prompt.isEmpty ? job.label : job.prompt).font(Typo.callout).lineLimit(2)
                Text(facts).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(1)
                HStack(spacing: Space.xs) {
                    if job.isActive { StatusDot(color: Theme.warn, pulsing: true) }
                    Text(job.status).font(Typo.footnote)
                        .foregroundStyle(job.state == "failed" ? Theme.danger : job.isActive ? Theme.warnText : Theme.secondary)
                }
                if job.state == "running", let p = job.progress { ProgressView(value: min(max(p, 0), 1)).tint(Theme.brand) }
                if !job.notice.isEmpty { Text(job.notice).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(3) }
                if !job.error.isEmpty { Text(job.error).font(Typo.footnote).foregroundStyle(Theme.danger).lineLimit(4) }
            }
            Spacer(minLength: Space.xs)
            VStack(alignment: .trailing, spacing: Space.xs) {
                if job.isActive {
                    Button("Cancel", role: .destructive, action: cancel)
                        .accessibilityIdentifier("studio.queue.cancel.\(job.id)")
                } else {
                    if job.state != "done" { Button("Retry", action: retry).accessibilityIdentifier("studio.queue.retry.\(job.id)") }
                    Button("Clear", action: clear).tint(Theme.secondary).accessibilityIdentifier("studio.queue.clear.\(job.id)")
                }
            }
            .buttonStyle(.bordered).controlSize(.small)
        }
        .padding(.vertical, Space.xxs)
        .accessibilityIdentifier("studio.queue.\(job.id)")
    }

    /// "Quick video · Wide · 5 s · from a chat", as the web row.
    private var facts: String {
        let p = job.params
        let parts: [String?] = [job.label,
                p["aspect"]?.string.map(Studio.aspectLabel),
                p["seconds"]?.int.map { "\($0) s" },
                job.fromChat ? "from a chat" : nil,
                job.pair ? "on both Sparks" : nil,
                job.isActive ? job.estimateS.map { "about " + Studio.duration($0) } : nil]
        return parts.compactMap { $0 }.joined(separator: " · ")
    }
}

/// A gallery row on a phone: the picture, its prompt and how it was made.
struct StudioEntryRow: View {
    var entry: Studio.Entry

    var body: some View {
        let j = entry.job
        HStack(alignment: .top, spacing: Space.m) {
            StudioThumb(id: entry.output.id, filename: entry.output.filename, kind: entry.output.kind)
                .frame(width: 64, height: 64)
                .clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
                .overlay(alignment: .bottomTrailing) {
                    if entry.output.kind == "video" {
                        Image(systemName: "play.circle.fill").foregroundStyle(.white).shadow(radius: 2).padding(3)
                    }
                }
            VStack(alignment: .leading, spacing: 3) {
                Text(j.prompt.isEmpty ? j.label : j.prompt).font(Typo.callout).lineLimit(2)
                Text(meta).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, Space.xxs)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("studio.entry.\(entry.key)")
    }

    private var meta: String {
        let j = entry.job
        if entry.isInput { return "Start image of \(j.label)" }
        let parts: [String?] = [j.label,
                j.params["seed"]?.double.map { "seed \(Int64($0))" },
                j.durationMs.map { Studio.duration($0 / 1000) },
                j.fromChat ? "from a chat" : nil]
        return parts.compactMap { $0 }.joined(separator: " · ")
    }
}

/// The test set: known prompts run the same way every time, Before and After side by side.
struct StudioBenchRows: View {
    var bench: Studio.Bench?
    var note: String?
    var starting: Bool
    @Binding var pick: String?
    var start: () -> Void
    var open: (Studio.BenchRun, Studio.BenchCase, String, Studio.Output) -> Void

    var body: some View {
        let runs = bench?.runs ?? []
        let run = runs.first { $0.run == pick } ?? runs.first
        Text("Known prompts run the same way every time. Before: the idea as typed, prompt enhancer off. After: the idea through Improve prompt, enhancer on. Same seed for both.")
            .font(Typo.footnote).foregroundStyle(Theme.secondary)
        HStack(spacing: Space.s) {
            Button(action: start) {
                HStack(spacing: Space.xs) {
                    if bench?.running == true || starting { ProgressView().controlSize(.small) }
                    Text(bench?.running == true ? "Running the test set…" : "Run the test set")
                }
            }
            .buttonStyle(.dsPrimary)
            .disabled(bench == nil || bench?.running == true || starting)
            .accessibilityIdentifier("studio.bench.run")
            Spacer(minLength: Space.xs)
            if runs.count > 1 {
                Menu {
                    ForEach(runs) { r in
                        Button { pick = r.run } label: {
                            if r.run == run?.run { Label(r.run, systemImage: "checkmark") } else { Text(r.run) }
                        }
                    }
                } label: {
                    Label(run?.run ?? "Run", systemImage: "clock.arrow.circlepath").font(Typo.callout)
                }
                .accessibilityIdentifier("studio.bench.pick")
            }
        }
        if let note { Text(note).font(Typo.footnote).foregroundStyle(Theme.secondary) }
        if bench == nil {
            ProgressView().frame(maxWidth: .infinity)
        } else if let run {
            Text(run.summary + (run.finished ? "" : " (still running)")).font(Typo.footnote).foregroundStyle(Theme.secondary)
                .accessibilityIdentifier("studio.bench.summary")
            ForEach(run.cases) { c in caseRow(run, c) }
        } else {
            Text("No run yet.").foregroundStyle(Theme.secondary)
        }
    }

    private func caseRow(_ run: Studio.BenchRun, _ c: Studio.BenchCase) -> some View {
        VStack(alignment: .leading, spacing: Space.s) {
            Text(c.title).font(Typo.bodyStrong)
            Text(c.meta).font(Typo.footnote).foregroundStyle(Theme.secondary)
            HStack(alignment: .top, spacing: Space.m) {
                ForEach(run.variants, id: \.self) { name in
                    variantCell(run, c, name).frame(maxWidth: .infinity, alignment: .topLeading)
                }
            }
        }
        .padding(.vertical, Space.xs)
        .accessibilityIdentifier("studio.bench.case.\(c.id)")
    }

    @ViewBuilder private func variantCell(_ run: Studio.BenchRun, _ c: Studio.BenchCase, _ name: String) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            if let v = c.variants[name] {
                Text(Studio.variantLabel(name) + (v.durationMs.map { " · \($0 / 1000) s" } ?? ""))
                    .font(Typo.calloutStrong)
                if let o = v.media {
                    Button { open(run, c, name, o) } label: {
                        StudioThumb(id: o.id, filename: o.filename, kind: o.kind, run: run.run)
                            .frame(maxWidth: .infinity).aspectRatio(1, contentMode: .fit)
                            .clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
                            .overlay {
                                if o.kind == "video" { Image(systemName: "play.circle.fill").font(.title2).foregroundStyle(.white).shadow(radius: 2) }
                            }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Open \(Studio.variantLabel(name))")
                } else if !v.error.isEmpty {
                    Text(v.error).font(Typo.footnote).foregroundStyle(Theme.danger).lineLimit(4)
                }
                ForEach(Array(v.checks.enumerated()), id: \.offset) { _, x in
                    Text(x.line).font(Typo.footnote).foregroundStyle(x.ok ? Theme.secondary : Theme.danger)
                }
                DisclosureGroup {
                    Text(v.prompt).font(Typo.footnote).foregroundStyle(Theme.secondary).textSelection(.enabled)
                    if let e = v.enhancedPrompt, !e.isEmpty {
                        Text("Enhanced prompt: \(e)").font(Typo.footnote).foregroundStyle(Theme.secondary).textSelection(.enabled)
                    }
                } label: {
                    Text("Prompt used").font(Typo.footnote)
                }
            } else {
                Text(Studio.variantLabel(name)).font(Typo.calloutStrong)
                Text("Not run").font(Typo.footnote).foregroundStyle(Theme.tertiary)
            }
        }
    }
}
