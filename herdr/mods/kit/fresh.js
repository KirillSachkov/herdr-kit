import { absolute } from "./platform.js";
// A new chat before its first message: the field in the middle, and under it where the chat will work.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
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
  }
  /** Fields can't be made while drawing. */
  fields() {
    const field = placeholder => { const f = InputState.new({ placeholder }); f.on("change", (_e, cx) => cx.notify()); return f; };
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
    return v_flex().size_full().justify_center().items_center().pb(SIZE.under)
      .child(h_flex().w(wide).h(SIZE.title).pb(22).justify_center().items_end().font_family(face()).text_size(27).line_height("36px").gap(8)
        .child(div().flex_none().child(d.project ? T("What shall we do in") : T("What shall we do?"))).children(d.project ? [h_flex().min_w(0).child(div().min_w(0).truncate().font_semibold().child(base(d.project))).child(div().flex_none().child("?"))] : []))
      .child(measured(div().id("kit-fresh-write").w(wide), s => { this.tall = s.h; }).child(write))
      .child(h_flex().w(wide).h(SIZE.row).pt(6).px(6).gap(2).items_center().text_size(12.5)
        .child(this.projects(t, d)).children(d.project ? this.places(t, d) : [])
        .child(div().flex_1()).child(right))
      .child(h_flex().w(wide).h(SIZE.said).px(8).children(said ? [said] : []));
  }

  projects(t, d) {
    const { chat } = this, m = chat.menus, label = [icon("folder", 13), div().min_w(0).truncate().child(d.project ? base(d.project) : T("Choose a project")), down(t)];
    return m.menu(t, "project", label, { about: T("Project"), width: 270, anchor: "top_left", field: this.filter, opened: () => this.filter?.set_value(""), items: () => {
      const q = this.filter?.value().trim().toLowerCase() ?? "", hidden = store.hiddenProjects();
      const list = buildProjects({ threads: chat.threads(), used: chat.sessions, pins: store.pinnedProjects(), extra: store.addedProjects(), hidden, now: Date.now() }).filter(x => absolute(x.path)), fits = name => name.toLowerCase().includes(q);
      // Those taken out come only when they are looked for; a press puts one back.
      const found = list.filter(x => fits(x.name)).slice(0, 40), gone = q ? hidden.filter(p => fits(base(p))).slice(0, 5) : [];
      return { head: list.length > 8 || hidden.length ? [sift(t, this.filter), line(t)] : [], list: [
        ...found.map(x => m.item(t, `kit-project-${x.path}`, x.path === d.project, x.hint ? `${x.name} · ${x.hint}` : x.name, null, () => this.choose(x.path), null, null, { label: T("Remove from the list"), run: () => store.removeProject(x.path) })),
        ...gone.map(p => m.item(t, `kit-project-gone-${p}`, false, div().text_color(t.muted).truncate().child(base(p)), null, () => { store.keepProject(p); this.choose(p); }, null, T("removed")).tooltip(p)),
        ...(q && !found.length && !gone.length ? [div().p(9).text_color(t.dim).child(T("There is no such project"))] : []),
      ], foot: [
        ...(list.length || q ? [line(t)] : []),
        m.item(t, "kit-project-add", false, T("Add a folder…"), null, cx => cx.spawn(cx => chat.guard(cx, async () => { const project = await store.askProject(chat.folders); if (project) this.choose(project); })), icon("folder-plus", 13).text_color(t.muted)),
      ] };
    } });
  }
  choose(project) { this.filter?.set_value(""); store.setDraft({ project, tree: null }); store.choose(project); }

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
