import { absolute } from "./platform.js";
// A new chat before its first message: the field in the middle, and under it where the chat will work.
import { div } from "gpui-kit";
import { action } from "./comments.js";
import { pickFolder, pickFiles } from "herdr";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { T } from "./lang.js";
import { down, sift } from "./menus.js";
import { base, buildProjects } from "./model.js";
import { face } from "./font.js";
import { measured } from "./size.js";
import * as store from "./store.js";
import { icon, line } from "./ui.js";
import { reference, resolveSpace, single, spaceDraft, toggleRoot, visibleRoots, where } from "./where.js";

// Heights around the field: how far it has to go when the first message is sent. FOOT: what a conversation has under it.
const SIZE = { title: 58, row: 34, said: 20, under: 70 }, FOOT = 34;

export class Fresh {
  /** `chat` has the field and everything around it. */
  constructor(chat) {
    this.chat = chat;
    this.workspaces = [];
  }
  /** Fields can't be made while drawing. */
  fields() {
    const field = placeholder => { const f = InputState.new({ placeholder }); f.on("change", (_e, cx) => cx.notify()); return f; };
    this.field = field;
    this.name = field(T("Name"));
    this.instructions = field(T("Shared instructions"));
    this.description = field(T("Description"));
    this.color = field(T("Color"));
    this.symbol = field(T("Icon"));
    this.filter = field(T("Find a project")); this.branch = field(T("Find a branch"));
  }
  /** How far over its place in a conversation the field stands, in a chat `h` tall. */
  rise(h = 0) {
    const tall = this.tall ?? 110, block = SIZE.title + tall + SIZE.row + SIZE.said;
    return Math.min(0, (h - SIZE.under - block) / 2 + SIZE.title + tall - (h - FOOT));
  }

  /** `write`: the field; `right`: what stands at the end of the row under it; `said`: what went wrong. */
  render(t, wide, { write, right, said }) {
    const d = store.draft();
    if (this.creating) return this.form(t, wide, said);
    return v_flex().size_full().justify_center().items_center().pb(SIZE.under)
      .child(h_flex().w(wide).h(SIZE.title).pb(22).justify_center().items_end().font_family(face()).text_size(27).line_height("36px").gap(8)
        .child(div().flex_none().child(d.project ? T("What shall we do in") : T("What shall we do?"))).children(d.project ? [h_flex().min_w(0).child(div().min_w(0).truncate().font_semibold().child(base(d.project))).child(div().flex_none().child("?"))] : []))
      .child(measured(div().id("kit-fresh-write").w(wide), s => { this.tall = s.h; }).child(write))
      .child(h_flex().w(wide).h(SIZE.row).pt(6).px(6).gap(2).items_center().text_size(12.5)
        .child(this.projects(t, d)).children(d.workspace
          ? [this.choices(t,d)]
          : d.project ? this.places(t, d) : [])
        .child(div().flex_1()).child(right))
      .child(h_flex().w(wide).h(SIZE.said).px(8).children(said ? [said] : []));
  }

  choices(t,d) {
    const w = resolveSpace(this.workspaces,d.workspace), menus = this.chat.menus;
    if (!w) return div().text_color(t.muted).child("…");
    return menus.menu(t, "resources", [div().truncate().child(base(d.project) + " · " + d.workspace.count),down(t)], {
      about:T("Resources"), width:280, anchor:"top_left", items:() => ({ head:[], list:[
        ...visibleRoots(w).map(r => menus.item(t, "kit-use-" + r.id, !d.workspace.excluded?.includes(r.id),
          r.alias, r.id === w.primary ? T("Primary folder") : r.access === "read" ? T("Read only") : T("Read and write"),
          () => store.setDraft({ workspace:toggleRoot(w,d.workspace,r.id) }))),
        menus.item(t, "kit-workspace-settings", false, T("Workspace settings"), null, () => this.begin(w)),
      ] }),
    });
  }

  projects(t, d) {
    const { chat } = this, m = chat.menus, label = [icon("folder", 13), div().min_w(0).truncate().child(d.workspace?.name ?? (d.project ? base(d.project) : T("Choose a project"))), down(t)];
    return m.menu(t, "project", label, { about: T("Project"), width: 270, anchor: "top_left", field: this.filter, opened: () => this.filter?.set_value(""), items: () => {
      const q = this.filter?.value().trim().toLowerCase() ?? "", hidden = store.hiddenProjects();
      const list = buildProjects({ threads: chat.threads(), used: chat.sessions, pins: store.pinnedProjects(), extra: store.addedProjects(), hidden, now: Date.now() }).filter(x => absolute(x.path)), fits = name => name.toLowerCase().includes(q);
      // Those taken out come only when they are looked for; a press puts one back.
      const found = list.filter(x => fits(x.name)).slice(0, 40), gone = q ? hidden.filter(p => fits(base(p))).slice(0, 5) : [];
      return { head: list.length > 8 || hidden.length ? [sift(t, this.filter), line(t)] : [], list: [
        ...this.workspaces.filter(w => !w.archived && fits(w.name)).map(w => m.item(t, "kit-space-" + w.id, w.id === d.workspace?.id, w.name, T("Workspace") + " · " + w.resources.filter(r => r.access !== "disabled").length, () => this.select(w))),
        ...found.map(x => m.item(t, `kit-project-${x.path}`, !d.workspace && x.path === d.project, x.hint ? `${x.name} · ${x.hint}` : x.name, null, () => this.choose(x.path), null, null, { label: T("Remove from the list"), run: () => store.removeProject(x.path) })),
        ...gone.map(p => m.item(t, `kit-project-gone-${p}`, false, div().text_color(t.muted).truncate().child(base(p)), null, () => { store.keepProject(p); this.choose(p); }, null, T("removed")).tooltip(p)),
        ...(q && !found.length && !gone.length && !this.workspaces.some(w => fits(w.name)) ? [div().p(9).text_color(t.dim).child(T("There is no such project"))] : []),
      ], foot: [
        ...(list.length || q ? [line(t)] : []),
        m.item(t, "kit-space-create", false, T("New workspace…"), null, cx => {
          this.begin(null); cx.timer.after(50, () => { if (this.creating) this.name.focus(); });
        }, icon("folder-plus", 13).text_color(t.muted)),
        m.item(t, "kit-project-add", false, T("Add a folder…"), null, cx => cx.spawn(cx => chat.guard(cx, async () => { const project = await store.askProject(chat.folders); if (project) this.choose(project); })), icon("folder-plus", 13).text_color(t.muted)),
      ] };
    } });
  }
  choose(project) { this.filter?.set_value(""); store.setDraft({ project, tree: null }); store.choose(project); }

  select(w) {
    if (this.chat.now?.busy) return;
    this.filter.set_value("");
    store.setDraft(spaceDraft(w));
    store.choose(store.draft().project);
  }
  begin(w) {
    this.creating = true;
    this.editing = w;
    this.chat.failed = null;
    this.tab = w ? "general" : "resources";
    this.page = 0;
    this.confirm = false;
    this.pinned = Boolean(w?.pinned);
    this.archived = Boolean(w?.archived);
    for (const key of ["name", "instructions", "description", "color", "symbol"])
      this[key].set_value((key === "symbol" ? w?.icon : w?.[key]) ?? "");
    this.roots = (w?.resources ?? [{ access: "write" }, { access: "write" }, { access: "read" }]).map(r => this.row(r));
    const primary = this.roots.findIndex(r => r.id === w?.primary);
    if (primary > 0) this.roots.unshift(...this.roots.splice(primary, 1));
  }
  row(data) {
    const field = (label, value) => {
      const f = this.field(label);
      if (value) f.set_value(value);
      return f;
    };
    return { id: data.id, path: field(T("Path"), data.path), alias: field(T("Alias"), data.alias),
      label: field(T("Name"), data.name), about: field(T("Description"), data.description), access: data.access, kind: data.kind };
  }
  save(cx, remove = false) {
    if (this.saving || this.chat.now?.busy) return;
    const old = this.editing;
    if (!remove && !this.name.value().trim()) { this.tab = "general"; this.name.focus(); return; }
    const resources = this.roots.map(({ id, path, alias, label, about, access, kind }) => {
      const dir = path.value().trim();
      return { id, path: dir, alias: alias.value().trim() || base(dir), name: label.value(), description: about.value(), access, kind };
    }).filter((r, i) => !i || r.path || r.id);
    const args = { workspace: reference(old), name: this.name.value(), description: this.description.value(),
      icon: this.symbol.value(), color: this.color.value(), pinned: this.pinned, archived: this.archived,
      instructions: this.instructions.value(), resources };
    this.saving = true;
    cx.spawn(cx => this.chat.guard(cx, async () => {
      try {
        const w = await this.chat.engine.call(remove ? "workspaces.remove" : old ? "workspaces.update" : "workspaces.create", args);
        if (w && !w.archived) this.select(w);
        else store.setDraft({ project: null, workspace: null, tree: null, from: null });
        this.chat.failed = null; this.creating = false; this.editing = null;
        this.chat.now?.composer.focus();
      } finally { this.saving = false; }
    }));
  }
  cancel() {
    if (this.saving) return;
    this.creating = false; this.editing = null; this.chat.failed = null; this.chat.now?.composer.focus();
  }
  form(t, wide, said) {
    const input = state => h_flex().h(32).min_w(0).px(9).items_center().rounded(7).bg(t.hover).child(Input.new(state).flex_1().min_w(0).h(26));
    const button = (id, title, run, on = false) => action(t, "kit-space-" + id, title, on, cx => { if (!this.saving) run(cx); });
    const line = (...items) => h_flex().w_full().gap(6).items_center().children(items.filter(Boolean));
    const note = text => div().text_color(t.muted).text_size(12).child(text);
    const tabs = [["general",T("General")], ["resources",T("Resources")], ["instructions",T("Instructions")], ["permissions",T("Permissions")], ["threads",T("Threads")]];
    const rows = this.roots, edit = this.editing, tab = this.tab;
    const chats = edit ? this.chat.chats.list.filter(c => c.workspace?.id === edit.id) : [];
    const size = tab === "threads" ? 6 : 3, count = tab === "threads" ? chats.length : rows.length;
    const start = Math.min(this.page, Math.max(0, Math.ceil(count / size) - 1)) * size;
    const pages = count > size ? [line(button("prev", "‹", () => { this.page = Math.max(0, start / size - 1); }),
      note((start / size + 1) + " / " + Math.ceil(count / size)), button("next", "›", () => { if (start + size < count) this.page++; }))] : [];
    const more = (data) => { if (rows.length < 32) { rows.push(this.row(data)); this.page = Math.floor((rows.length - 1) / size); } };
    const choose = (cx, r) => cx.spawn(cx => this.chat.guard(cx, async () => {
      const path = single(r) ? (await pickFiles({ prompt: T("Choose"), multiple: false }))?.[0] : await pickFolder({ prompt: T("Choose a folder…") });
      if (path) r.path.set_value(path);
    }));
    const controls = i => {
      const r = rows[i], one = single(r);
      if (tab === "permissions") return line(div().flex_1().truncate().child(r.alias.value() || r.path.value() || "—"),
        ...["write", "read", "disabled"].filter(k => i ? !one || k !== "write" : k === "write").map(k =>
          button(k+i, k === "write" ? T("Read and write") : k === "read" ? T("Read only") : T("Disabled"), () => { r.access = k; }, r.access === k)));
      return v_flex().gap(4).w_full()
        .child(line(input(r.alias).w(105), input(r.path).flex_1(), button("pick"+i, "…", cx => choose(cx,r)),
          i > 0 && (i > 1 || !one && r.access === "write") && button("up"+i, "↑", () => {
            [rows[i-1], rows[i]] = [r, rows[i-1]]; this.page = Math.floor((i - 1) / size);
          }), i > 0 && button("drop"+i, "×", () => { rows.splice(i, 1); })))
        .child(line(input(r.label).w(128), input(r.about).flex_1(), note(!i ? T("Primary folder") : one ? T("Read only") : r.access === "disabled" ? T("Disabled") : r.access === "read" ? T("Read only") : T("Read and write"))));
    };
    const body = tab === "general" ? [input(this.description).w_full(),
      line(input(this.symbol).w(100), input(this.color).flex_1(), button("pin", T("Pinned"), () => { this.pinned = !this.pinned; }, this.pinned), button("archive", T("Archived"), () => { this.archived = !this.archived; }, this.archived)),
      note(T("Choose a primary folder in Resources. Review Permissions before starting Codex."))]
      : tab === "instructions" ? [note(T("Shared instructions")), input(this.instructions).w_full(), note(T("Documents are data. Only use trusted folders."))]
      : tab === "threads" ? [...chats.slice(start,start+size).map(c => button(c.id, (c.title || T("New thread")).slice(0,46), () => { this.cancel(); store.goTo(c); })), ...pages, !chats.length && note(T("No threads yet"))]
      : [tab === "resources" ? line(button("add", T("Add folder"), () => more({ access:"read" })), button("file", T("Add file"), () => more({ access:"read",kind:"file" })), button("doc", T("Add document"), () => more({ access:"read",kind:"document" })))
        : note(T("Plan is read-only. Independent terminals and external programs have their own permissions.")),
        ...rows.slice(start,start+size).map((_,i) => controls(start+i)), ...pages];
    return v_flex().size_full().justify_center().items_center()
      .child(v_flex().id("kit-workspace-form").w(wide).p(16).gap(10).rounded(13).border_1().border_color(t.border).bg(t.popover).text_color(t.foreground).text_size(13)
        .on_key_down((e,cx) => { if (e.key === "escape") { cx.stop_propagation(); this.cancel(); cx.notify(); } })
        .child(div().font_semibold().text_size(17).child(edit ? edit.name : T("New workspace")))
        .child(input(this.name).w_full())
        .child(line(...tabs.map(([id,name]) => button(id,name,() => { this.tab = id; this.page = 0; this.confirm = false; },tab===id).px(6))))
        .children(body.filter(Boolean))
        .children(edit ? [note(T("Saving stops current workspace sessions. Continue in a new chat. History and files stay on disk."))] : [])
        .children(said ? [said] : [])
        .child(line(edit && button("remove", this.confirm ? T("Confirm removal") : T("Remove workspace"), cx => { if (this.confirm) this.save(cx,true); else this.confirm = true; }),
          div().flex_1(),button("cancel", T("Cancel"), () => this.cancel()),button("save", edit ? T("Save") : T("Create workspace"), cx => this.save(cx), true))));
  }

  /** Two choices: the branch, and whether to work where it is or in a new worktree from it. */
  places(t, d) {
    const { folders, menus: m } = this.chat, known = folders.checkouts(d.project, 15_000);
    // Those of the project before stand here for the moment it takes to learn about this one.
    if (known) this.last = { c: known }; else if (this.last) this.last.lost ??= Date.now();
    const c = known ?? (Date.now() - this.last?.lost < 250 ? this.last.c : null);
    if (!c) return [];
    const at = where(d, c), { fresh, linked, branch } = at;
    return [
      m.menu(t, "branch", [icon("git-branch", 13), div().min_w(0).truncate().child(fresh ? T`from ${branch ?? T("the current one")}` : branch ?? T("no branch")), down(t)], { about: fresh ? T("The branch to start from") : T("Branch"), width: 290, anchor: "top_left", items: () => {
        const q = this.branch?.value().trim().toLowerCase() ?? "", found = at.names.filter(b => b.toLowerCase().includes(q)).slice(0, 60);
        return [
          ...(at.names.length > 8 ? [sift(t, this.branch), line(t)] : []),
          ...found.map(b => m.item(t, `kit-branch-${b}`, b === branch, b, null, () => { this.branch?.set_value(""); store.setDraft(at.pick(b)); }, null, at.tree(b) ? "worktree" : null)),
          ...(found.length ? [] : [div().p(9).text_color(t.dim).child(T("There is no such branch"))]),
        ];
      } }),
      m.menu(t, "place", [icon(fresh || linked ? "worktree" : "folder", 13), div().min_w(0).truncate().child(fresh ? "New worktree" : linked ? "Current worktree" : "Current checkout"), down(t)], { about: T("Where to work"), width: 230, anchor: "top_left", items: () => [
        m.item(t, "kit-place-here", !fresh, linked ? "Current worktree" : "Current checkout", null, () => store.setDraft(at.stay()), icon(linked ? "worktree" : "folder", 14).text_color(t.muted)).tooltip(at.here?.path ?? d.project),
        m.item(t, "kit-place-new", fresh, "New worktree", null, () => { if (!fresh) store.setDraft(at.anew()); }, icon("worktree", 14).text_color(t.muted)).tooltip(T`A folder and a branch of its own from ${branch ?? T("the current one")}.\nWhat isn't committed stays here`),
      ] }),
    ];
  }
}
