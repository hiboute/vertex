import Foundation
import UniformTypeIdentifiers

/// Unsloth Studio's YAML training config (sections `model`, `data`, `training`,
/// `lora`, `output` of scalars), as the web Train page's Load YAML and Save YAML
/// (vertex-plugins plugins/train client.js `toYaml`, `parseYaml`, `fromYaml`).
enum TrainYAML {
    /// The file type the Save YAML and Load YAML pickers use.
    static let type: UTType = UTType(filenameExtension: "yaml") ?? .plainText

    // MARK: Writing

    /// The form as a Studio config, with the same keys and order as the web's.
    static func text(_ d: Train.Draft) -> String {
        var params: [String: JSONValue] = [:]
        if case .object(let p)? = d.config["params"] { params = p }
        let c = d.config
        let ds = c["dataset"] ?? .null
        func n(_ key: String) -> JSONValue? { params[key] }
        func nonZero(_ key: String) -> JSONValue? { (params[key]?.double ?? 0) != 0 ? params[key] : nil }
        func nonEmpty(_ v: JSONValue?) -> JSONValue? { (v?.string ?? "").isEmpty ? nil : v }
        let method = c["method"]?.string ?? "qlora"
        var sections: [(String, [(String, JSONValue?)])] = []
        sections.append(("model", [
            ("model_name", c["model"]),
            ("training_type", .string(method == "full" ? "Full Finetuning" : "LoRA/QLoRA")),
            ("load_in_4bit", .bool(method == "qlora")),
            ("max_seq_length", n("context")),
        ]))
        if let file = ds["file"], !(file.string ?? "").isEmpty {
            sections.append(("data", [
                ("local_dataset", file), ("format_type", ds["format"]), ("eval_split", nonEmpty(ds["eval_split"])),
            ]))
        } else {
            sections.append(("data", [
                ("dataset", ds["hf"]), ("subset", nonEmpty(ds["subset"])), ("train_split", ds["split"]),
                ("format_type", ds["format"]), ("eval_split", nonEmpty(ds["eval_split"])),
            ]))
        }
        sections.append(("training", [
            ("project_name", c["name"]), ("num_epochs", nonZero("epochs")), ("max_steps", nonZero("max_steps")),
            ("learning_rate", n("lr")), ("batch_size", n("batch")), ("gradient_accumulation_steps", n("grad_accum")),
            ("warmup_ratio", n("warmup_ratio")), ("lr_scheduler_type", n("scheduler")), ("weight_decay", n("weight_decay")),
            ("random_seed", n("seed")), ("packing", n("packing")), ("train_on_completions", n("train_on_responses")),
            ("save_steps", nonZero("save_steps")), ("eval_steps", nonZero("eval_steps")),
        ]))
        sections.append(("lora", [("lora_r", n("rank")), ("lora_alpha", n("alpha")), ("lora_dropout", n("dropout"))]))
        sections.append(("output", [("merged_16bit", c.at("output.merged")), ("gguf", nonEmpty(c.at("output.gguf")))]))
        let body: [String] = sections.map { (name: String, rows: [(String, JSONValue?)]) -> String in
            let lines: [String] = rows.compactMap { (key: String, v: JSONValue?) -> String? in
                guard let v, !v.isNull else { return nil }
                return "  \(key): \(scalar(v))"
            }
            return ([name + ":"] + lines).joined(separator: "\n")
        }
        return (["# Unsloth Studio training config, from the Vertex Train page"] + body + [""]).joined(separator: "\n\n")
    }

    /// One value as the web writes it: strings quoted (JSON) only when YAML needs it.
    static func scalar(_ v: JSONValue) -> String {
        switch v {
        case .string(let s):
            let special = CharacterSet(charactersIn: ":#{}[],&*?|<>=!%@`'\"").union(.whitespacesAndNewlines)
            guard s.isEmpty || s.rangeOfCharacter(from: special) != nil else { return s }
            let data = (try? JSONEncoder().encode(s)) ?? Data("\"\"".utf8)
            return String(decoding: data, as: UTF8.self)
        case .bool(let b): return b ? "true" : "false"
        case .number(let x):
            if x == x.rounded(), abs(x) < 1e15 { return String(Int(x)) }
            return String(x)
        case .null: return "null"
        default: return ""
        }
    }

    // MARK: Reading

    /// A two-level YAML file (sections of scalars, which is what Studio's configs
    /// are): section name to its keys; a top-level scalar is kept under "" .
    static func parse(_ text: String) -> [String: [String: JSONValue]] {
        var out: [String: [String: JSONValue]] = [:]
        var section: String?
        for raw in text.components(separatedBy: .newlines) {
            let line = stripComment(raw)
            guard !line.trimmingCharacters(in: .whitespaces).isEmpty else { continue }
            let indented = line.first == " " || line.first == "\t"
            guard let colon = line.firstIndex(of: ":") else { continue }
            let key = line[..<colon].trimmingCharacters(in: .whitespaces)
            guard isKey(key) else { continue }
            let rest = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
            if !indented {
                if rest.isEmpty {
                    section = key
                    if out[key] == nil { out[key] = [:] }
                } else {
                    out["", default: [:]][key] = value(rest)
                    section = nil
                }
            } else if let section {
                out[section, default: [:]][key] = value(rest)
            }
        }
        return out
    }

    /// The line without a `# comment` (a whole-line one, or one after a space).
    private static func stripComment(_ line: String) -> String {
        if line.trimmingCharacters(in: .whitespaces).hasPrefix("#") { return "" }
        var quote: Character?
        var prev: Character = " "
        for (i, ch) in zip(line.indices, line) {
            if let q = quote { if ch == q { quote = nil } }
            else if ch == "\"" || ch == "'" { quote = ch }
            else if ch == "#", prev == " " || prev == "\t" { return String(line[..<i]) }
            prev = ch
        }
        return line
    }

    private static func isKey(_ k: String) -> Bool {
        guard let f = k.first, f.isLetter || f == "_" else { return false }
        return k.allSatisfy { $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" }
    }

    /// A scalar: quoted strings, true/false/yes/no, null/~, numbers, else the text.
    static func value(_ raw: String) -> JSONValue {
        let v = raw.trimmingCharacters(in: .whitespaces)
        if v.count >= 2, v.hasPrefix("\""), v.hasSuffix("\"") {
            if let s = try? JSONDecoder().decode(String.self, from: Data(v.utf8)) { return .string(s) }
            return .string(String(v.dropFirst().dropLast()))
        }
        if v.count >= 2, v.hasPrefix("'"), v.hasSuffix("'") { return .string(String(v.dropFirst().dropLast())) }
        switch v.lowercased() {
        case "true", "yes": return .bool(true)
        case "false", "no": return .bool(false)
        case "", "null", "~": return .null
        default: break
        }
        if v.range(of: #"^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$"#, options: .regularExpression) != nil, let n = Double(v) {
            return .number(n)
        }
        return .string(v)
    }

    // MARK: Into the form

    /// The config read into `form` (what the file does not say is kept), as the
    /// web's `fromYaml`. Nil when the file has no `model` section.
    static func apply(_ text: String, to form: Train.Draft, bases: [Train.Base]) -> Train.Draft? {
        let y = parse(text)
        guard let m = y["model"] else { return nil }
        let d = y["data"] ?? [:]
        let t = y["training"] ?? [:]
        let l = y["lora"] ?? [:]
        let o = y["output"] ?? [:]
        var f = form
        func str(_ v: JSONValue?) -> String? {
            switch v {
            case .string(let s)?: return s.isEmpty ? nil : s
            case .number(let n)?: return scalar(.number(n))
            case .bool(let b)?: return b ? "true" : "false"
            default: return nil
            }
        }
        if let name = str(m["model_name"]) {
            if let lib = bases.first(where: { $0.id == name || $0.repo == name || $0.name == name }) {
                f.fromLibrary = true; f.model = lib.id
            } else {
                f.fromLibrary = false; f.hfModel = name
            }
        }
        if let type = str(m["training_type"]) {
            f.method = type.lowercased().contains("full") ? "full" : m["load_in_4bit"]?.bool == false ? "lora" : "qlora"
        } else if m["load_in_4bit"]?.bool == false {
            f.method = "lora"
        }
        if let ctx = m["max_seq_length"]?.int, ctx > 0 { f.context = ctx }
        if let ds = str(d["dataset"]) { f.fromUpload = false; f.hf = ds }
        if let local = str(d["local_dataset"]) {
            f.fromUpload = true
            f.file = local.split(separator: "/").last.map(String.init) ?? local
        }
        if let s = str(d["subset"]) { f.subset = s }
        if let s = str(d["train_split"]) { f.split = s }
        if let s = str(d["eval_split"]) { f.evalSplit = s }
        if let fmt = str(d["format_type"]) {
            f.format = fmt == "chatml" ? "chat" : (["auto", "alpaca", "sharegpt", "chat", "text"].contains(fmt) ? fmt : "auto")
        }
        if let p = str(t["project_name"]) { let s = Train.Draft.slug(p); if !s.isEmpty { f.name = s } }
        if let steps = t["max_steps"]?.int, steps > 0 {
            f.useSteps = true; f.maxSteps = steps
        } else if let epochs = t["num_epochs"]?.double, epochs > 0 {
            f.useSteps = false; f.epochs = epochs
        }
        if let v = t["learning_rate"]?.double ?? str(t["learning_rate"]).flatMap({ Double($0) }) { f.lr = v }
        if let v = t["batch_size"]?.int { f.batch = v }
        if let v = t["gradient_accumulation_steps"]?.int { f.gradAccum = v }
        if let v = t["warmup_ratio"]?.double { f.warmupRatio = v }
        if let v = str(t["lr_scheduler_type"]) { f.scheduler = v }
        if let v = t["weight_decay"]?.double { f.weightDecay = v }
        if let v = t["random_seed"]?.int { f.seed = v }
        if let v = t["packing"]?.bool { f.packing = v }
        if let v = t["train_on_completions"]?.bool { f.trainOnResponses = v }
        if let v = t["save_steps"]?.int { f.saveSteps = v }
        if let v = t["eval_steps"]?.int { f.evalSteps = v }
        if let v = l["lora_r"]?.int { f.rank = v }
        if let v = l["lora_alpha"]?.int { f.alpha = v }
        if let v = l["lora_dropout"]?.double { f.dropout = v }
        if let v = o["merged_16bit"]?.bool { f.merged = v }
        if let g = o["gguf"] { f.gguf = str(g) ?? "" }
        return f
    }

    /// The file name Save YAML suggests: the run's name.
    static func fileName(_ d: Train.Draft) -> String {
        let n = d.effectiveName
        return (n.isEmpty ? "train" : n) + ".yaml"
    }
}
