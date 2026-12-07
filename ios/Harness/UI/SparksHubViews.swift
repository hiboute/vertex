import SwiftUI

/// What the Sparks screen's pages share while open: the console state, the library,
/// and the last notice or error. A class so a pushed detail page follows each refresh.
@MainActor @Observable
final class SparksLive {
    var state: Sparks.State?
    var library: Sparks.Library?
    var libraryError: String?
    var notice: String?
    var error: String?
}

// MARK: Small parts

/// An org's initial on a colour picked from its name, as on the web (no logos).
struct OrgAvatar: View {
    var org: String
    var big = false

    private static let colors: [UInt32] = [0x4D6BFE, 0x615CED, 0x0F766E, 0xC2410C, 0x76B900, 0x334155, 0xBE185D, 0x0369A1, 0x7C3AED, 0xB45309]

    var body: some View {
        let hash = org.unicodeScalars.reduce(UInt32(0)) { ($0 &* 31 &+ $1.value) }
        let rgb = Self.colors[Int(hash % UInt32(Self.colors.count))]
        Text(String(org.first ?? "?").uppercased())
            .font(.system(size: big ? 20 : 14, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: big ? 44 : 32, height: big ? 44 : 32)
            .background(Color(red: Double((rgb >> 16) & 0xFF) / 255, green: Double((rgb >> 8) & 0xFF) / 255, blue: Double(rgb & 0xFF) / 255),
                        in: RoundedRectangle(cornerRadius: big ? 10 : 8, style: .continuous))
            .accessibilityHidden(true)
    }
}

struct FitBadge: View {
    var fit: Sparks.Fit
    var withLeft = false

    var body: some View {
        DSBadge(text: withLeft ? fit.labelWithLeft : fit.label, tone: tone)
    }

    private var tone: DSBadge.Tone {
        switch fit { case .one: .info; case .both: .warn; case .no: .danger }
    }
}

/// A Spark in the page header: dot, name, what it serves, memory.
struct SparkChip: View {
    var spark: Sparks.Spark

    var body: some View {
        HStack(spacing: 6) {
            StatusDot(color: !spark.ok ? Theme.danger : spark.busy || spark.loadingLabel != nil ? Theme.warn : Theme.success,
                      pulsing: spark.busy || spark.loadingLabel != nil)
            Text(spark.name).font(Typo.captionStrong)
            Text(label).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1)
        }
        .padding(.horizontal, 10).padding(.vertical, 5)
        .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("sparks.chip.\(spark.name)")
    }

    private var label: String {
        let what = spark.loadingLabel ?? spark.slotLabel ?? (spark.ok ? "idle" : "offline")
        let short = what.count > 26 ? String(what.prefix(25)) + "…" : what
        return [short, spark.memory].compactMap { $0 }.joined(separator: " · ")
    }
}

/// A running download, copy, check or delete beside what started it: title, bar, Log, Cancel.
struct JobProgressLine: View {
    var job: Sparks.Job
    var controls: Bool
    var onLog: () -> Void
    var onCancel: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Text(job.title).font(Typo.footnoteStrong).lineLimit(2)
            if let p = job.progress { ProgressView(value: min(max(p, 0), 1)) } else { ProgressView().progressViewStyle(.linear) }
            if !job.detail.isEmpty { Text(job.detail).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(2) }
            HStack(spacing: Space.l) {
                Button("Log", action: onLog).buttonStyle(.borderless)
                if job.cancellable {
                    Button("Cancel", role: .destructive, action: onCancel).buttonStyle(.borderless).disabled(!controls)
                }
            }
            .font(Typo.calloutStrong)
        }
        .padding(Space.m)
        .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
        .accessibilityIdentifier("sparks.job.\(job.id)")
    }
}

/// A row of small grey stat chips.
struct StatChips: View {
    var items: [String]

    var body: some View {
        WrapRow(spacing: 6, leading: true) {
            ForEach(items, id: \.self) { s in
                Text(s).font(Typo.caption).foregroundStyle(Theme.secondary)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(Theme.sunken, in: Capsule())
            }
        }
    }
}

// MARK: Lists

struct HubRowView: View {
    var row: Sparks.HubRow
    var fit: Sparks.Fit?
    var onDevice: Bool
    var job: Sparks.Job?

    var body: some View {
        HStack(alignment: .top, spacing: Space.m) {
            OrgAvatar(org: row.org)
            VStack(alignment: .leading, spacing: 3) {
                Text(row.name).font(Typo.bodyStrong).lineLimit(1).truncationMode(.middle)
                HStack(spacing: 6) {
                    Text(row.org).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(1)
                    if let fit { FitBadge(fit: fit) } else if row.gguf { DSBadge(text: "GGUF", tone: .neutral) }
                    if onDevice { DSBadge(text: "On Device", tone: .neutral) }
                }
                Text("♡ \(Sparks.compact(row.likes)) · ↓ \(Sparks.compact(row.downloads))" + (Sparks.paramsText(row.params).map { " · \($0)" } ?? ""))
                    .font(Typo.caption).foregroundStyle(Theme.tertiary)
                if let job { ProgressView(value: min(max(job.progress ?? 0, 0), 1)) }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }
}

struct DeviceRowView: View {
    var model: Sparks.LibModel
    var nodes: [String]
    var job: Sparks.Job?

    var body: some View {
        HStack(alignment: .top, spacing: Space.m) {
            OrgAvatar(org: model.org)
            VStack(alignment: .leading, spacing: 3) {
                Text(model.name).font(Typo.bodyStrong).lineLimit(1).truncationMode(.middle)
                HStack(spacing: 6) {
                    Text(Sparks.gb(model.size)).font(Typo.footnote).foregroundStyle(Theme.secondary)
                    ForEach(nodes, id: \.self) { n in
                        let d = model.on[n]
                        DSBadge(text: n, tone: d == nil ? .neutral : d!.partial || d!.busy != nil ? .warn : .info)
                            .opacity(d == nil ? 0.5 : 1)
                    }
                    if model.newer { DSBadge(text: "update", tone: .info) }
                }
                Text([model.presets.isEmpty ? nil : model.presets.count == 1 ? "1 recipe" : "\(model.presets.count) recipes", model.usedLabel]
                    .compactMap { $0 }.joined(separator: " · "))
                    .font(Typo.caption).foregroundStyle(model.serving.isEmpty ? Theme.tertiary : Theme.success)
                if let job { ProgressView(value: min(max(job.progress ?? 0, 0), 1)) }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }
}

// MARK: Discover detail

/// One Hugging Face model: tags, variant and size, where it fits, Download to a
/// Spark (or one and a copy), stats, then the model card.
struct HubDetailView: View {
    var repo: String
    var live: SparksLive
    var run: (Sparks.Action, String?) async -> Void
    var onLog: (Sparks.Job) -> Void
    @Environment(HarnessStore.self) private var store
    @State private var model: Sparks.HubModel?
    @State private var loadError: String?
    @State private var variantId: String?
    @State private var destId: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.l) {
                if let loadError { Text(loadError).foregroundStyle(Theme.danger) }
                if let m = model, let s = live.state { content(m, s) } else if loadError == nil { ProgressView().frame(maxWidth: .infinity) }
            }
            .padding(Space.l)
            .frame(maxWidth: 900, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Theme.bg)
        .navigationTitle(model?.row.name ?? repo).navigationBarTitleDisplayMode(.inline)
        .task(id: repo) { await load() }
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { model = Demo.hubModel(repo); return }
        #endif
        do { model = try await Sparks.model(store.rpc, repo: repo); loadError = nil }
        catch let e { loadError = e.localizedDescription }
    }

    @ViewBuilder private func content(_ m: Sparks.HubModel, _ s: Sparks.State) -> some View {
        let nodes = s.sparks.map(\.name)
        let variant = m.variants.first { $0.id == variantId } ?? Sparks.defaultVariant(m, sparks: s.sparks)
        let bytes = variant?.bytes ?? m.row.bytes
        let fit = Sparks.fit(bytes, sparks: s.sparks)
        let dests = Sparks.destinations(nodes)
        let dest = dests.first { $0.id == destId } ?? Sparks.defaultDestination(fit, nodes: nodes)
        let short = dest.flatMap { Sparks.shortOfDisk(bytes, dest: $0, library: live.library) }
        let have = live.library?.have(repo: m.row.id) ?? []
        let running = Sparks.job(in: s.jobs, repo: m.row.id)

        HStack(alignment: .top, spacing: Space.m) {
            OrgAvatar(org: m.row.org, big: true)
            VStack(alignment: .leading, spacing: 2) {
                Text(m.row.name).font(Typo.title).textSelection(.enabled)
                HStack(spacing: 4) {
                    Text(m.row.org).foregroundStyle(Theme.secondary)
                    if let url = URL(string: "https://huggingface.co/\(m.row.id)") {
                        Text("·").foregroundStyle(Theme.tertiary)
                        Link("Hugging Face ↗", destination: url)
                    }
                }
                .font(Typo.footnote)
            }
        }
        StatChips(items: [m.row.vision ? "Vision" : nil, m.row.pipeline?.replacingOccurrences(of: "-", with: " "),
                          m.row.gguf ? "GGUF" : m.library, m.arch, m.baseModel.map { "Base: \($0)" }, m.row.gated ? "gated" : nil].compactMap { $0 })

        VStack(alignment: .leading, spacing: Space.m) {
            if m.variants.count > 1 {
                Picker("Variant", selection: Binding(get: { variant?.id ?? "" }, set: { variantId = $0 })) {
                    ForEach(m.variants) { v in Text("\(v.label) · \(Sparks.gb(v.bytes))").tag(v.id) }
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("hub.variant")
            } else if let variant {
                LabeledContent("Variant", value: variant.label)
            }
            HStack(spacing: Space.s) {
                Text(Sparks.gb(bytes)).font(Typo.bodyStrong).monospacedDigit()
                if let fit { FitBadge(fit: fit, withLeft: true) }
            }
            if let dest {
                Picker("To", selection: Binding(get: { dest.id }, set: { destId = $0 })) {
                    ForEach(dests) { d in Text(d.label).tag(d.id) }
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("hub.destination")
            }
            Button {
                guard let dest else { return }
                let label = variant.flatMap { $0.whole ? nil : String($0.label.replacingOccurrences(of: "[^A-Za-z0-9_.:+-]+", with: "-", options: .regularExpression).prefix(60)) }
                Task { await run(.download(repo: m.row.id, node: dest.node, copyTo: dest.copy, include: variant?.include ?? [], label: label), "Downloading \(m.row.id).") }
            } label: {
                Label("Download", systemImage: "arrow.down.circle").frame(maxWidth: .infinity)
            }
            .buttonStyle(.ds(.primary))
            .disabled(!s.controls || running != nil || short != nil || variant == nil || dest == nil)
            .accessibilityIdentifier("hub.download")

            if let running {
                JobProgressLine(job: running, controls: s.controls, onLog: { onLog(running) },
                                onCancel: { Task { await run(.cancel(job: running.id), nil) } })
            }
            Group {
                if let short {
                    Text("Not enough disk on \(short): \(Sparks.gb(bytes)) needed, \(Sparks.gb(live.library?.totals[short]?.free)) free.")
                        .foregroundStyle(Theme.danger)
                } else {
                    Text([bytes.map(Sparks.downloadNote), have.isEmpty ? nil : "Already on \(have.joined(separator: " + ")).",
                          m.row.gated ? "Gated on Hugging Face: the Sparks need an HF token with access to it." : nil]
                        .compactMap { $0 }.joined(separator: " "))
                        .foregroundStyle(Theme.secondary)
                }
            }
            .font(Typo.footnote)
            if let notice = live.notice { Label(notice, systemImage: "checkmark.circle").font(Typo.footnote).foregroundStyle(Theme.success) }
            if let error = live.error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
        }
        .padding(Space.l)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 1))

        StatChips(items: [m.row.updated.map { "updated " + Sparks.ago($0.timeIntervalSince1970) },
                          m.row.created.map { "created " + $0.formatted(.dateTime.month(.abbreviated).year()) },
                          "↓ \(Sparks.compact(m.row.downloads))", "♡ \(Sparks.compact(m.row.likes))",
                          Sparks.paramsText(m.row.params).map { "\($0) params" }, m.license,
                          variant.map { "\($0.files) files" }].compactMap { $0 })

        if m.readme.isEmpty {
            Text("This model has no model card.").font(Typo.footnote).foregroundStyle(Theme.secondary)
        } else {
            MarkdownView(text: m.readme)
        }
    }
}

// MARK: On Device detail

/// One model on the Sparks: where it is, its recipes with Start, Load with the
/// console defaults, and per Spark Copy here, Check and Delete (typed confirm).
struct DeviceDetailView: View {
    var modelId: String
    var live: SparksLive
    var run: (Sparks.Action, String?) async -> Void
    var onLog: (Sparks.Job) -> Void
    @State private var loading: String?
    @State private var deleting: String?

    var body: some View {
        let m = live.library?.models.first { $0.id == modelId }
        ScrollView {
            VStack(alignment: .leading, spacing: Space.l) {
                if let m, let s = live.state { content(m, s) }
                else if live.library != nil { Text("This model is no longer on the Sparks.").foregroundStyle(Theme.secondary) }
                else { ProgressView().frame(maxWidth: .infinity) }
            }
            .padding(Space.l)
            .frame(maxWidth: 900, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Theme.bg)
        .navigationTitle(m?.name ?? "Model").navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Load \(m?.name ?? "") on \(loading ?? "")?", isPresented: Binding(get: { loading != nil }, set: { if !$0 { loading = nil } }),
                            titleVisibility: .visible) {
            Button("Load") {
                if let m, let node = loading { Task { await run(.launch(model: m.id, node: node, route: nil), "Started \(m.name).") } }
            }
        } message: {
            Text("It replaces what \(loading ?? "this Spark") serves now, with the console's defaults on the default route.")
        }
        .sheet(item: Binding(get: { deleting.map(NodeTarget.init) }, set: { deleting = $0?.node })) { t in
            if let m {
                DeleteModelSheet(name: m.name, node: t.node, size: m.on[t.node]?.size) { typed in
                    await run(.delete(model: m.id, node: t.node, confirm: typed), "Started: delete \(m.name) from \(t.node).")
                }
                .dsSheet()
            }
        }
    }

    struct NodeTarget: Identifiable { var node: String; var id: String { node } }

    @ViewBuilder private func content(_ m: Sparks.LibModel, _ s: Sparks.State) -> some View {
        let nodes = s.sparks.map(\.name)
        let complete = m.complete(nodes)
        let running = Sparks.job(in: s.jobs, repo: m.repo, model: m.id)
        let recipes = m.presets.compactMap { r in s.presets.first { $0.id == r.id } }
        let vision = recipes.contains { $0.tags.contains("vision") }
        let revision = complete.first.flatMap { m.on[$0]?.revision }

        HStack(alignment: .top, spacing: Space.m) {
            OrgAvatar(org: m.org, big: true)
            VStack(alignment: .leading, spacing: 2) {
                Text(m.name).font(Typo.title).textSelection(.enabled)
                HStack(spacing: 4) {
                    Text([m.repo, revision.map { "revision \($0.prefix(7))" }].compactMap { $0 }.joined(separator: " · "))
                        .foregroundStyle(Theme.secondary).lineLimit(1).truncationMode(.middle)
                    if let repo = m.repo, let url = URL(string: "https://huggingface.co/\(repo)") {
                        Text("·").foregroundStyle(Theme.tertiary)
                        Link("Hugging Face ↗", destination: url)
                    }
                }
                .font(Typo.footnote)
            }
        }
        StatChips(items: [vision ? "Vision" : nil, m.format, m.quant, Sparks.gb(m.size), m.newer ? "newer on Hugging Face" : nil, m.usedLabel].compactMap { $0 })
        if let running {
            JobProgressLine(job: running, controls: s.controls, onLog: { onLog(running) },
                            onCancel: { Task { await run(.cancel(job: running.id), nil) } })
        }
        if let notice = live.notice { Label(notice, systemImage: "checkmark.circle").font(Typo.footnote).foregroundStyle(Theme.success) }
        if let error = live.error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }

        Text("Recipes with this model").font(Typo.bodyStrong).padding(.top, Space.s)
        box {
            if recipes.isEmpty {
                Text("No recipe uses this model yet. Load it with the console defaults, or add a recipe on the console.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            ForEach(recipes) { p in
                VStack(alignment: .leading, spacing: Space.s) {
                    Text(p.label).font(Typo.bodyStrong)
                    Text([p.both ? "both Sparks" : p.runsOn.joined(separator: " or "), p.route.map { "serves as \($0)" },
                          p.available ? nil : "weights not on every Spark yet"].compactMap { $0 }.joined(separator: " · "))
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                    WrapRow(spacing: Space.s, leading: true) {
                        if p.both {
                            small("Start on both") { Task { await run(.preset(p.id, node: nil, route: nil), "Started \(p.label).") } }
                                .disabled(!s.controls || !p.available)
                        } else {
                            ForEach(p.runsOn, id: \.self) { n in
                                small("Start on \(n)") { Task { await run(.preset(p.id, node: n, route: nil), "Started \(p.label).") } }
                                    .disabled(!s.controls || !p.available)
                            }
                        }
                    }
                }
                .accessibilityIdentifier("device.recipe.\(p.id)")
            }
            if !complete.isEmpty {
                Divider()
                VStack(alignment: .leading, spacing: Space.s) {
                    Text("Load with the console defaults").font(Typo.bodyStrong)
                    Text("No recipe: its own context, on the default route.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    WrapRow(spacing: Space.s, leading: true) {
                        ForEach(complete, id: \.self) { n in
                            small("Load on \(n)") { loading = n }.disabled(!s.controls)
                        }
                    }
                }
            }
        }

        Text("On the Sparks").font(Typo.bodyStrong).padding(.top, Space.s)
        box {
            ForEach(nodes, id: \.self) { n in
                let d = m.on[n]
                let del = m.deletable[n]
                VStack(alignment: .leading, spacing: Space.s) {
                    HStack {
                        Text(n).font(Typo.bodyStrong)
                        Spacer()
                        if let size = d?.size { Text(Sparks.gb(size)).font(Typo.footnote).monospacedDigit().foregroundStyle(Theme.secondary) }
                    }
                    Text(d == nil ? "not on this Spark" : [d!.status, del?.ok == false ? del?.reason : nil].compactMap { $0 }.joined(separator: " · "))
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                    WrapRow(spacing: Space.s, leading: true) {
                        if d == nil && !complete.isEmpty {
                            small("Copy here") { Task { await run(.copy(model: m.id, to: n), "Started: \(m.name) → \(n).") } }
                                .disabled(!s.controls || running != nil)
                                .accessibilityIdentifier("device.copy.\(n)")
                        }
                        if let d, !d.partial {
                            small("Check") { Task { await run(.verify(model: m.id, node: n), "Started: check \(m.name).") } }
                                .disabled(!s.controls || d.busy != nil)
                                .accessibilityIdentifier("device.verify.\(n)")
                        }
                        if d != nil {
                            small("Delete", role: .destructive) { deleting = n }
                                .disabled(!s.controls || del?.ok == false)
                                .accessibilityIdentifier("device.delete.\(n)")
                        }
                    }
                }
                if n != nodes.last { Divider() }
            }
        }
        Text("Delete is always yours to press: the harness never deletes on its own.")
            .font(Typo.footnote).foregroundStyle(Theme.secondary)
    }

    private func box<C: View>(@ViewBuilder _ c: () -> C) -> some View {
        VStack(alignment: .leading, spacing: Space.m) { c() }
            .padding(Space.l)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
    }

    private func small(_ title: String, role: ButtonRole? = nil, _ action: @escaping () -> Void) -> some View {
        Button(title, role: role, action: action)
            .font(Typo.calloutStrong)
            .foregroundStyle(role == .destructive ? Theme.danger : Theme.ink)
            .padding(.horizontal, Space.m).frame(minHeight: 36)
            .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
            .buttonStyle(.borderless)
    }
}

/// Delete from one Spark: the model name typed (or filled by Copy name) arms the button.
struct DeleteModelSheet: View {
    var name: String
    var node: String
    var size: Double?
    var onDelete: (String) async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var typed = ""
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("This removes its files from \(node) (\(Sparks.gb(size))). Type the model name to confirm.")
                    HStack {
                        Text(name).font(.scaled(size: 14, design: .monospaced)).textSelection(.enabled).lineLimit(2)
                        Spacer()
                        Button("Copy name") { UIPasteboard.general.string = name; typed = name }
                            .buttonStyle(.borderless)
                            .accessibilityIdentifier("device.delete.copyName")
                    }
                    TextField("Model name", text: $typed)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityIdentifier("device.delete.confirm")
                } footer: {
                    Text("Delete is always yours to press: the harness never deletes on its own.")
                }
            }
            .navigationTitle("Delete \(name) from \(node)?").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .destructiveAction) {
                    Button("Delete from \(node)", role: .destructive) {
                        busy = true
                        Task { await onDelete(typed); dismiss() }
                    }
                    .disabled(typed != name || busy)
                    .accessibilityIdentifier("device.delete.go")
                }
            }
        }
    }
}
