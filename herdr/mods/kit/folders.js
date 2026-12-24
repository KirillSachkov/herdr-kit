// Which checkout and which project a folder belongs to, as the engine knows it. Each folder is asked about once. No drawing here, tests/place.test.ts runs it.
// `at` and `project` are for a drawing: they answer at once, and the answer on its way redraws whoever asked. What acts on it waits for `find`.

export class Folders {
  #known = new Map();
  #asking = new Map();
  #trees = new Map();
  constructor(engine) { this.engine = engine; }

  /** The list of sessions names the project of each folder in it, but not the checkout. */
  learn(sessions) {
    const put = (dir, project) => { const k = this.#known.get(dir); if (k?.project !== project) this.#known.set(dir, { ...k, project }); };
    for (const s of sessions) { put(s.cwd, s.project); put(s.project, s.project); }
  }
  /** { top, project }: `top` is the checkout, null outside git. null: not known yet. */
  at(dir) {
    const k = this.#known.get(dir);
    if (k?.top !== undefined) return k;
    if (dir && this.engine.ws) this.find(dir).catch(() => {});
    return null;
  }
  /** The same, once it's known. */
  find(dir) {
    const k = this.#known.get(dir);
    if (k?.top !== undefined) return Promise.resolve(k);
    if (!this.#asking.has(dir)) this.#asking.set(dir, this.engine.call("root", { dir }).then(r => {
      const v = { top: r.top ?? null, project: r.project ?? dir };
      this.#known.set(dir, v);
      return v;
    }).finally(() => this.#asking.delete(dir)));
    return this.#asking.get(dir);
  }
  /** { trees, branches } of a project, the main checkout first, asked again once older than `ms`; null: not known yet, or not a repository. For a drawing, like `at`. */
  checkouts(project, ms = 60_000) {
    let c = this.#trees.get(project);
    if (project && this.engine.ws && (!c || Date.now() - c.at > ms)) {
      this.#trees.set(project, c = { ...c, at: Date.now() });
      this.engine.call("git.trees", { root: project }).then(r => { c.now = r; }, () => { c.now ??= null; });
    }
    return c?.now ?? null;
  }
  /** All checkouts of a project as they are this moment; outside git none. */
  trees(project) { return this.engine.call("git.trees", { root: project }).then(r => { this.#trees.set(project, { at: Date.now(), now: r }); return r.trees ?? []; }, () => []); }
  /** A new worktree has come: the list is old. */
  forget(project) { this.#trees.delete(project); }
  /** The project a list puts a folder under; one nobody knows yet stands for itself. */
  project = dir => {
    if (!dir) return null;
    return this.#known.get(dir)?.project ?? this.at(dir)?.project ?? dir;
  };
}
