import { absolute } from "./platform.js";
// A new chat before its first message: the field in the middle, and under it where the chat will work.
import { div } from "gpui-kit";
import { action } from "./comments.js";
import { pickFolder } from "herdr";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { T } from "./lang.js";
import { down, sift } from "./menus.js";
import { base, buildProjects } from "./model.js";
import { face } from "./font.js";
import { measured } from "./size.js";
import * as store from "./store.js";
import { icon, line } from "./ui.js";
import { where } from "./where.js";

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
    this.name = field(T("Name"));
    this.instructions = field(T("Shared instructions"));
    this.roots = [T("Primary folder"), T("Additional folder"), T("Additional folder")].map((label, i) =>
      ({ path: field(label), alias: field(T("Alias")), access: i === 2 ? "read" : "write" }));
    for (const f of [this.name, this.instructions, ...this.roots.flatMap(r => [r.alias, r.path])]) {
      f.on("submit", (_e, cx) => { if (this.creating) this.save(cx); });
    }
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
          ? [div().text_color(t.muted).truncate().child(base(d.project) + " · " + d.workspace.count)]
          : d.project ? this.places(t, d) : [])
        .child(div().flex_1()).child(right))
      .child(h_flex().w(wide).h(SIZE.said).px(8).children(said ? [said] : []));
  }

  projects(t, d) {
    const { chat } = this, m = chat.menus, label = [icon("folder", 13), div().min_w(0).truncate().child(d.workspace?.name ?? (d.project ? base(d.project) : T("Choose a project"))), down(t)];
    return m.menu(t, "project", label, { about: T("Project"), width: 270, anchor: "top_left", field: this.filter, opened: () => this.filter?.set_value(""), items: () => {
      const q = this.filter?.value().trim().toLowerCase() ?? "", hidden = store.hiddenProjects();
      const list = buildProjects({ threads: chat.threads(), used: chat.sessions, pins: store.pinnedProjects(), extra: store.addedProjects(), hidden, now: Date.now() }).filter(x => absolute(x.path)), fits = name => name.toLowerCase().includes(q);
      // Those taken out come only when they are looked for; a press puts one back.
      const found = list.filter(x => fits(x.name)).slice(0, 40), gone = q ? hidden.filter(p => fits(base(p))).slice(0, 5) : [];
      return { head: list.length > 8 || hidden.length ? [sift(t, this.filter), line(t)] : [], list: [
        ...this.workspaces.filter(w => !w.archived && fits(w.name)).map(w => m.item(t, "kit-space-" + w.id, w.id === d.workspace?.id, w.name, T("Workspace") + " · " + w.resources.length, () => this.select(w))),
        ...found.map(x => m.item(t, `kit-project-${x.path}`, !d.workspace && x.path === d.project, x.hint ? `${x.name} · ${x.hint}` : x.name, null, () => this.choose(x.path), null, null, { label: T("Remove from the list"), run: () => store.removeProject(x.path) })),
        ...gone.map(p => m.item(t, `kit-project-gone-${p}`, false, div().text_color(t.muted).truncate().child(base(p)), null, () => { store.keepProject(p); this.choose(p); }, null, T("removed")).tooltip(p)),
        ...(q && !found.length && !gone.length && !this.workspaces.some(w => fits(w.name)) ? [div().p(9).text_color(t.dim).child(T("There is no such project"))] : []),
      ], foot: [
        ...(list.length || q ? [line(t)] : []),
        m.item(t, "kit-space-create", false, T("New workspace…"), null, cx => {
          this.creating = true; this.chat.failed = null; cx.timer.after(50, () => { if (this.creating) this.name.focus(); });
        }, icon("folder-plus", 13).text_color(t.muted)),
        m.item(t, "kit-project-add", false, T("Add a folder…"), null, cx => cx.spawn(cx => chat.guard(cx, async () => { const project = await store.askProject(chat.folders); if (project) this.choose(project); })), icon("folder-plus", 13).text_color(t.muted)),
      ] };
    } });
  }
  choose(project) { this.filter?.set_value(""); store.setDraft({ project, tree: null }); store.choose(project); }

  select(w) {
    const project = w.resources.find(r => r.id === w.primary)?.path;
    if (!project || this.chat.now?.busy) return;
    this.filter.set_value("");
    store.setDraft({ project, tree: null, from: null, workspace: { id: w.id, revision: w.revision, name: w.name, count: w.resources.length } });
    store.choose(project);
  }
  save(cx) {
    if (this.saving || this.chat.now?.busy) return;
    const resources = this.roots.map(({ path, alias, access }) => {
      const dir = path.value().trim();
      return { path: dir, alias: alias.value().trim() || base(dir), access };
    }).filter((r, i) => !i || r.path);
    this.saving = true;
    cx.spawn(cx => this.chat.guard(cx, async () => {
      try {
        const w = await this.chat.engine.call("workspaces.create", { name: this.name.value(), instructions: this.instructions.value(), resources });
        this.select(w); this.creating = false;
        this.name.set_value(""); this.instructions.set_value("");
        this.roots.forEach((r, i) => { r.path.set_value(""); r.alias.set_value(""); r.access = i === 2 ? "read" : "write"; });
        this.chat.now?.composer.focus();
      } finally { this.saving = false; }
    }));
  }
  cancel() {
    if (this.saving) return;
    this.creating = false; this.chat.failed = null; this.chat.now?.composer.focus();
  }
  form(t, wide, said) {
    const input = state => h_flex().h(32).min_w(0).px(9).items_center().rounded(7).bg(t.hover).child(Input.new(state).flex_1().min_w(0).h(26));
    return v_flex().size_full().justify_center().items_center()
      .child(v_flex().id("kit-workspace-form").w(wide).p(18).gap(11).rounded(13).border_1().border_color(t.border).bg(t.popover).text_color(t.foreground).text_size(13)
        .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); this.cancel(); cx.notify(); } })
        .child(div().font_semibold().text_size(17).child(T("New workspace")))
        .child(input(this.name).w_full())
        .child(div().text_color(t.muted).child(T("The first folder is primary. Choose Codex and an explicit access mode before sending.")))
        .children(this.roots.map((r, i) => h_flex().w_full().gap(7).items_center()
          .child(input(r.alias).w(100)).child(input(r.path).flex_1())
          .child(action(t, "kit-space-pick-" + i, "…", false, cx => cx.spawn(cx => this.chat.guard(cx, async () => {
            const dir = await pickFolder({ prompt: T("Choose a folder…") });
            if (dir) r.path.set_value(dir);
          }))).tooltip(T("Choose a folder…")))
          .child(i ? action(t, "kit-space-mode-" + i, r.access === "read" ? T("Read only") : T("Read and write"), false, () => {
            r.access = r.access === "read" ? "write" : "read";
          }).w(132).justify_center() : div().w(132).text_center().text_color(t.muted).child(T("Read and write")))))
        .child(input(this.instructions).w_full())
        .children(said ? [said] : [])
        .child(h_flex().justify_end().gap(8)
          .child(action(t, "kit-space-cancel", T("Cancel"), false, () => this.cancel()))
          .child(action(t, "kit-space-save", T("Create workspace"), true, cx => this.save(cx)))));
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
