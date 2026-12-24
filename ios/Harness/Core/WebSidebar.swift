import Foundation

/// The web app's sidebar entries, read from the web app itself.
///
/// dsh has no server list of sidebar entries: each client plugin registers a
/// `sidebar.panellist` slot in the browser (`{id, order, label}` plus an icon
/// component), and `dsh-client-ui-sidebar` renders them, sorted by order, as
/// buttons in `<nav aria-label="Global panels">` (the More launcher is the one
/// with `aria-expanded`). So the app loads the web app in a hidden web view
/// with its own cookies and reads that nav: label and SVG icon per entry, in
/// order. A plugin that adds an entry on the web adds it here, with no app update.
struct WebPanel: Codable, Identifiable, Equatable {
    var label: String
    /// The icon's `<svg>` markup as the web renders it (strokes in `currentColor`).
    var svg: String?
    /// A row of the sidebar's More menu (`sidebar.panellist.actions`), not of the panel list.
    var more: Bool? = nil
    var id: String { label }
    var inMore: Bool { more == true }
}

enum WebSidebar {
    /// Reads the panel list; null until the web app has rendered it.
    static let readScript = """
    (() => {
      const navs = [...document.querySelectorAll('nav')];
      const nav = navs.find(n => n.getAttribute('aria-label') === 'Global panels')
        || navs.find(n => n.querySelector('button[aria-label]'));
      if (!nav) return null;
      // Row buttons only: not the More launcher, nor a row's own pin / unpin button.
      // dsh localizes the unpin button's label ("Désépingler Projects de la barre
      // latérale" in French), so it is matched by dsh's panelUnpin class too;
      // parse() also drops a label that names the row before it.
      const rowAction = b => /panelUnpin/.test(b.className || '')
        || /^(un)?pin\\b.*\\bsidebar$/i.test((b.getAttribute('aria-label') || '').trim());
      const rows = [...nav.querySelectorAll('button[aria-label]')].filter(b => !b.hasAttribute('aria-expanded') && !rowAction(b));
      // dsh's product icons are `<svg><use href="#dsw-icon-…"/></svg>`, pointing at a symbol of the
      // page's icon sprite: alone, that markup draws nothing. Inline the symbol (its viewBox and
      // stroke attributes on the svg, its shapes in place of the use).
      const svgOf = b => {
        const s = b.querySelector('svg');
        if (!s) return null;
        const c = s.cloneNode(true);
        for (const u of [...c.querySelectorAll('use')]) {
          const ref = u.getAttribute('href') || u.getAttribute('xlink:href') || '';
          const t = ref.startsWith('#') ? document.getElementById(ref.slice(1)) : null;
          if (!t) continue;
          const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          if (t.tagName.toLowerCase() === 'symbol' || t.tagName.toLowerCase() === 'svg') {
            for (const a of [...t.attributes]) {
              if (a.name === 'viewBox') { if (!c.getAttribute('viewBox')) c.setAttribute('viewBox', a.value); }
              else if (a.name !== 'id' && a.name !== 'xmlns') g.setAttribute(a.name, a.value);
            }
            for (const k of t.childNodes) g.appendChild(k.cloneNode(true));
          } else g.appendChild(t.cloneNode(true));
          u.replaceWith(g);
        }
        return c.outerHTML;
      };
      if (!rows.length) return null;
      return JSON.stringify(rows.map(b => ({ label: b.getAttribute('aria-label'), svg: svgOf(b) })));
    })()
    """

    /// The More menu's rows (`sidebar.panellist.actions`, `button[role=menuitem]` in
    /// a portalled `[role=menu]`): opens the menu, answers null until its rows are
    /// there, then reads them and closes it. "[]" when there is no More launcher.
    static let moreScript = """
    (() => {
      const navs = [...document.querySelectorAll('nav')];
      const nav = navs.find(n => n.getAttribute('aria-label') === 'Global panels')
        || navs.find(n => n.querySelector('button[aria-label]'));
      const more = nav && nav.querySelector('button[aria-expanded]');
      if (!more) return '[]';
      const menu = [...document.querySelectorAll('[role="menu"]')].find(m => m.getClientRects().length > 0);
      const items = menu ? [...menu.querySelectorAll('button[role="menuitem"]')] : [];
      if (!items.length) { if (more.getAttribute('aria-expanded') !== 'true') more.click(); return null; }
      // dsh's product icons are `<svg><use href="#dsw-icon-…"/></svg>`, pointing at a symbol of the
      // page's icon sprite: alone, that markup draws nothing. Inline the symbol (its viewBox and
      // stroke attributes on the svg, its shapes in place of the use).
      const svgOf = b => {
        const s = b.querySelector('svg');
        if (!s) return null;
        const c = s.cloneNode(true);
        for (const u of [...c.querySelectorAll('use')]) {
          const ref = u.getAttribute('href') || u.getAttribute('xlink:href') || '';
          const t = ref.startsWith('#') ? document.getElementById(ref.slice(1)) : null;
          if (!t) continue;
          const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          if (t.tagName.toLowerCase() === 'symbol' || t.tagName.toLowerCase() === 'svg') {
            for (const a of [...t.attributes]) {
              if (a.name === 'viewBox') { if (!c.getAttribute('viewBox')) c.setAttribute('viewBox', a.value); }
              else if (a.name !== 'id' && a.name !== 'xmlns') g.setAttribute(a.name, a.value);
            }
            for (const k of t.childNodes) g.appendChild(k.cloneNode(true));
          } else g.appendChild(t.cloneNode(true));
          u.replaceWith(g);
        }
        return c.outerHTML;
      };
      const out = items.map(b => {
        const c = b.cloneNode(true);
        c.querySelectorAll('[aria-hidden="true"]').forEach(e => e.remove());
        return { label: (c.textContent || '').trim(), svg: svgOf(b), more: true };
      }).filter(x => x.label);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      if (more.getAttribute('aria-expanded') === 'true') more.click();
      return JSON.stringify(out);
    })()
    """

    /// Opens one panel by its label, then hides the web's own sidebar, so the
    /// panel fills the screen. Returns "opened", or null while the list is not there yet.
    static func openScript(_ label: String) -> String {
        let quoted = (try? String(decoding: JSONValue.string(label).encoded(), as: UTF8.self)) ?? "\"\""
        return """
        (() => {
          // The web app's first-run preview notice: dismiss it for the person.
          for (const d of document.querySelectorAll('[role="dialog"]')) {
            if (/Preview Notice/.test(d.textContent || '')) [...d.querySelectorAll('button')].find(x => /Continue/.test(x.textContent || ''))?.click();
          }
          const navs = [...document.querySelectorAll('nav')];
          const nav = navs.find(n => n.getAttribute('aria-label') === 'Global panels')
            || navs.find(n => n.querySelector('button[aria-label]'));
          let b = nav && [...nav.querySelectorAll('button[aria-label]')].find(x => x.getAttribute('aria-label') === \(quoted));
          if (!b && nav) {
            // A More menu row: open the menu, then pick the row by its text.
            const menu = [...document.querySelectorAll('[role="menu"]')].find(m => m.getClientRects().length > 0);
            b = menu && [...menu.querySelectorAll('button[role="menuitem"]')].find(x => {
              const c = x.cloneNode(true);
              c.querySelectorAll('[aria-hidden="true"]').forEach(e => e.remove());
              return (c.textContent || '').trim() === \(quoted);
            });
            if (!b) {
              const more = nav.querySelector('button[aria-expanded]');
              if (more && more.getAttribute('aria-expanded') !== 'true') more.click();
              return null;
            }
          }
          if (!b) return null;
          b.click();
          let side = nav;
          while (side.parentElement && side.parentElement !== document.body && side.parentElement.getBoundingClientRect().width < document.documentElement.clientWidth * 0.95) side = side.parentElement;
          // Collapse the sidebar's column (the layout is a grid: removing it would move the panel into its slot).
          if (side !== nav) Object.assign(side.style, { width: '0px', minWidth: '0px', maxWidth: '0px', overflow: 'hidden', flexBasis: '0px' });
          return 'opened';
        })()
        """
    }

    private static let cacheKey = "webSidebarPanels"

    static func cached() -> [WebPanel] {
        guard !Demo.isOn, let d = UserDefaults.standard.data(forKey: cacheKey) else { return [] }
        return (try? JSONDecoder().decode([WebPanel].self, from: d)) ?? []
    }

    static func cache(_ panels: [WebPanel]) {
        guard !Demo.isOn else { return }
        UserDefaults.standard.set(try? JSONEncoder().encode(panels), forKey: cacheKey)
    }

    /// A wide viewport for the web app on a phone (its layout has no phone size).
    /// The phone's own width, not a desktop one scaled down (text stays readable).
    static let viewportScript = """
    (() => {
      let m = document.querySelector('meta[name="viewport"]');
      if (!m) { m = document.createElement('meta'); m.name = 'viewport'; document.head.appendChild(m); }
      m.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
    })()
    """

    /// After the panel opened: the panel takes the whole width (the sidebar's
    /// grid column goes, not just its content), a 16 px gutter, and the page's
    /// own title is hidden when it repeats the native header's.
    static func layoutScript(_ label: String) -> String {
        let quoted = (try? String(decoding: JSONValue.string(label).encoded(), as: UTF8.self)) ?? "\"\""
        return """
        (() => {
          const label = \(quoted).trim().toLowerCase();
          const nav = [...document.querySelectorAll('nav')].find(n => n.getAttribute('aria-label') === 'Global panels')
            || [...document.querySelectorAll('nav')].find(n => n.querySelector('button[aria-label]'));
          if (!nav) return 'no-nav';
          let side = nav;
          while (side.parentElement && side.parentElement !== document.body && side.parentElement.getBoundingClientRect().width < document.documentElement.clientWidth * 0.95) side = side.parentElement;
          const frame = side.parentElement;
          if (!frame) return 'no-frame';
          side.style.setProperty('display', 'none', 'important');
          const cs = getComputedStyle(frame);
          if (cs.display.includes('grid')) frame.style.setProperty('grid-template-columns', 'minmax(0, 1fr)', 'important');
          for (const c of frame.children) {
            if (c === side) continue;
            // The column resize handles (8 px, col-resize, above the page): stretched like the
            // panel they covered it whole, so every click there dragged the hidden sidebar.
            if (c.hasAttribute('data-side') || /resize/.test(getComputedStyle(c).cursor)) {
              if (c.getAttribute('data-side') !== 'rightbar') c.style.setProperty('display', 'none', 'important');
              continue;
            }
            for (const [k, v] of [['grid-column', '1 / -1'], ['width', '100%'], ['max-width', '100%'], ['min-width', '0'], ['margin-left', '0'], ['left', '0'], ['box-sizing', 'border-box']])
              c.style.setProperty(k, v, 'important');
          }
          document.documentElement.style.setProperty('overflow-x', 'hidden');
          // The panel's top container: a gutter of at most 16 px on each side.
          const main = [...frame.children].find(c => c !== side && c.getBoundingClientRect().height > 0);
          for (const e of main ? [main, ...main.querySelectorAll('*')].slice(0, 400) : []) {
            const s = getComputedStyle(e);
            if (parseFloat(s.paddingLeft) > 16) e.style.setProperty('padding-left', '16px', 'important');
            if (parseFloat(s.paddingRight) > 16) e.style.setProperty('padding-right', '16px', 'important');
          }
          // The page's title repeats the header the app draws: hide it.
          const h = [...(main || document).querySelectorAll('h1, h2')].find(x => x.getBoundingClientRect().height > 0);
          if (h && (h.textContent || '').trim().toLowerCase() === label) h.style.setProperty('display', 'none', 'important');
          return 'laid-out';
        })()
        """
    }

    static func parse(_ raw: Any?) -> [WebPanel]? {
        guard let text = raw as? String, let data = text.data(using: .utf8),
              let panels = try? JSONDecoder().decode([WebPanel].self, from: data), !panels.isEmpty else { return nil }
        return withoutRowActions(panels.filter { !$0.label.isEmpty })
    }

    /// The panels without the rows' own pin / unpin buttons, in any language: the
    /// English pattern, or a label that names the row just before it inside a
    /// longer phrase ("Désépingler Projects de la barre latérale" after
    /// "Projects"). dsh puts each row's unpin button right after the row, with
    /// `panels.unpin` localized, and older caches can still hold them.
    static func withoutRowActions(_ panels: [WebPanel]) -> [WebPanel] {
        var out: [WebPanel] = []
        var previous: String?
        for p in panels {
            let action = isRowAction(p.label) || previous.map { isRowAction(p.label, after: $0) } == true
            if !action { out.append(p) }
            previous = p.label
        }
        return out
    }

    /// True when `label` is the localized "unpin {row} from sidebar" of the row
    /// `row`: it contains the row's whole name plus at least two more words
    /// ("Désépingler Projects de la barre latérale"), or, written without spaces
    /// (Chinese, Japanese), at least four more characters.
    static func isRowAction(_ label: String, after row: String) -> Bool {
        let name = row.trimmingCharacters(in: .whitespaces)
        let text = label.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty, text.count > name.count,
              let r = text.range(of: name, options: [.caseInsensitive, .diacriticInsensitive]) else { return false }
        let rest = String(text[..<r.lowerBound]) + " " + String(text[r.upperBound...])
        let words = rest.split(whereSeparator: { $0.isWhitespace })
        if words.count >= 2 { return true }
        let spaced = text.contains(where: { $0.isWhitespace })
        return !spaced && words.joined().count >= 4
    }

    /// A button inside a sidebar row that acts on the row ("Unpin Projects from
    /// sidebar", "Pin Sparks to sidebar"), not an entry of its own. The web's
    /// pinnable sidebar gives each row one, with its own aria-label.
    static func isRowAction(_ label: String) -> Bool {
        label.trimmingCharacters(in: .whitespaces)
            .range(of: #"^(un)?pin\b.*\bsidebar$"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// Entries with a native screen in the app, by the web's English label.
    static func native(_ label: String) -> NavEntry.Kind? {
        #if DEBUG
        // Debug: open every entry through the web, to check the web-panel path.
        if UserDefaults.standard.bool(forKey: "HarnessWebPanels") { return nil }
        #endif
        switch label.lowercased() {
        case "plugins": return .plugins
        case "connectors": return .connectors
        // dsh localizes its own entries: the web in French says "Tâches d'automatisation".
        case "automation tasks", "tâches d'automatisation", "tâches d’automatisation", "tareas de automatización",
             "automatisierungsaufgaben", "tarefas de automação", "задачи автоматизации", "自动化任务", "自動化タスク":
            return .automation
        case "sparks": return .sparks
        case "studio": return .studio
        case "voice": return .voice
        case "train": return .train
        // Projects are edited natively, never on the web page (his rule, 2026-12-06).
        case "projects": return .projects
        case "knowledge": return .knowledge
        case "red team": return .redteam
        #if os(iOS)
        // Native on iPhone and iPad (MissionsView); the Mac keeps the web panel.
        case "missions": return .missions
        #endif
        case "compute": return .compute
        case "today": return .today
        case "investigations": return .investigations
        case "nod": return .nod
        case "openbot": return .openbot
        case "computer": return .computer
        case "capabilities": return .capabilities
        case "runners & previews": return .runners
        // Artifacts are native (his rule: iOS screens are never a web view).
        case "artifacts": return .artifacts
        default: return nil
        }
    }

    /// The icon as a data URL, `currentColor` set to `hex` (the web inherits text color).
    static func iconURL(_ svg: String, hex: String) -> String {
        var s = svg.replacingOccurrences(of: "currentColor", with: hex)
        if !s.contains("xmlns=") { s = s.replacingOccurrences(of: "<svg", with: "<svg xmlns=\"http://www.w3.org/2000/svg\"") }
        return "data:image/svg+xml;base64," + Data(s.utf8).base64EncodedString()
    }

    /// The panel list: the web's sidebar rows, in order.
    static func entries(_ panels: [WebPanel]) -> [NavEntry] {
        withoutRowActions(panels).filter { !$0.inMore }.enumerated().map { i, p in
            NavEntry(kind: native(p.label) ?? .web(p.label), title: title(p.label), icon: fallbackIcon(p.label), order: i, svg: p.svg)
        }
    }

    /// The app's own name for a native screen the web shows in another language (the app is in
    /// English: "Tâches d'automatisation" is listed as "Automation tasks"); other labels as the web's.
    static func title(_ label: String) -> String {
        switch native(label) {
        case .automation: "Automation tasks"
        default: label
        }
    }

    /// What the app's More menu lists from the web: its More rows, without the
    /// ones the panel list already shows and the two plugin actions the app
    /// draws natively. Before the More rows were ever read (an older cache, no
    /// web app), Shortcut Extensions, unless the panel list still has it.
    static func moreEntries(_ panels: [WebPanel]) -> [NavEntry] {
        let listed = Set(panels.filter { !$0.inMore }.map { $0.label.lowercased() })
        let builtIn: Set<String> = ["browse other plugins", "create your plugin"]
        var rows = withoutRowActions(panels).filter { $0.inMore }
        if rows.isEmpty { rows = [WebPanel(label: "Shortcut Extensions", svg: nil, more: true)] }
        return rows.filter { !listed.contains($0.label.lowercased()) && !builtIn.contains($0.label.lowercased()) }
            .enumerated().map { i, p in
                NavEntry(kind: native(p.label) ?? .web(p.label), title: title(p.label), icon: fallbackIcon(p.label), order: i, svg: p.svg)
            }
    }

    private static func fallbackIcon(_ label: String) -> String {
        switch native(label) {
        case .plugins: "puzzlepiece.extension"
        case .connectors: "powerplug"
        case .automation: "clock"
        case .sparks: "server.rack"
        case .studio: "photo.on.rectangle.angled"
        case .voice: "waveform"
        case .train: "brain"
        case .projects: "tray.full"
        case .knowledge: "brain.head.profile"
        case .redteam: "shield.lefthalf.filled"
        case .missions: "checkmark.seal"
        case .compute: "cpu"
        case .today: "sun.max"
        case .investigations: "magnifyingglass"
        case .nod: "n.square"
        case .openbot: "person.2.wave.2"
        case .computer: "desktopcomputer"
        case .capabilities: "checkmark.shield"
        case .runners: "terminal"
        case .artifacts: "square.on.square"
        default: "square.grid.2x2"
        }
    }
}
