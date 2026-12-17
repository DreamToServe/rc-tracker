// Minimal GitHub REST client for the tracker. Uses conditional requests (ETags) so polling
// for unchanged data costs nothing against the rate limit.

const API = 'https://api.github.com';

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function nextLink(res) {
  const link = res.headers.get('Link');
  if (!link) return null;
  const part = link.split(',').map((s) => s.trim()).find((s) => s.endsWith('rel="next"'));
  return part ? part.slice(part.indexOf('<') + 1, part.indexOf('>')) : null;
}

export class GitHub {
  constructor(token, repo) {
    this.token = token;
    this.repo = repo;
    this.etags = new Map();
    this.bodies = new Map();
    this.lists = new Map();
  }

  async req(url, { method = 'GET', body, accept = 'application/vnd.github+json', conditional = false, raw = false } = {}) {
    if (!url.startsWith('http')) url = API + url;
    const headers = { Accept: accept, Authorization: `Bearer ${this.token}` };
    if (conditional && this.etags.has(url)) headers['If-None-Match'] = this.etags.get(url);
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    let res;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
      });
    } catch {
      throw new GitHubError("Can't reach GitHub. Check your connection.", 0);
    }

    if (res.status === 304) return { data: this.bodies.get(url), notModified: true, res };
    if (!res.ok) {
      let msg = '';
      try { msg = (await res.json()).message || ''; } catch {}
      throw new GitHubError(msg || `GitHub returned ${res.status}`, res.status);
    }
    const data = res.status === 204 ? null : raw ? await res.text() : await res.json();
    if (conditional) {
      const etag = res.headers.get('ETag');
      if (etag) {
        this.etags.set(url, etag);
        this.bodies.set(url, data);
      }
    }
    return { data, notModified: false, res };
  }

  // Fetches every page of a list. Returns notModified when page 1 is unchanged.
  async listAll(path) {
    const url = API + path;
    const first = await this.req(url, { conditional: true });
    if (first.notModified) {
      if (this.lists.has(url)) return { data: this.lists.get(url), notModified: true };
      this.etags.delete(url);
      return this.listAll(path);
    }
    let all = [...first.data];
    let next = nextLink(first.res);
    while (next) {
      const r = await this.req(next);
      all = all.concat(r.data);
      next = nextLink(r.res);
    }
    this.lists.set(url, all);
    return { data: all, notModified: false };
  }

  get r() { return `/repos/${this.repo}`; }

  user() { return this.req('/user'); }
  repoInfo() { return this.req(this.r); }

  async config() {
    try {
      return await this.req(`${this.r}/contents/config.json`, {
        accept: 'application/vnd.github.raw+json',
        raw: true,
        conditional: true,
      });
    } catch (e) {
      if (e.status === 404) return { data: null, notModified: false };
      throw e;
    }
  }

  milestones() { return this.listAll(`${this.r}/milestones?state=all&per_page=100`); }
  getMilestone(n) { return this.req(`${this.r}/milestones/${n}`); }
  createMilestone(body) { return this.req(`${this.r}/milestones`, { method: 'POST', body }); }
  updateMilestone(n, body) { return this.req(`${this.r}/milestones/${n}`, { method: 'PATCH', body }); }

  issues(milestone) { return this.listAll(`${this.r}/issues?milestone=${milestone}&state=all&per_page=100`); }
  getIssue(n) { return this.req(`${this.r}/issues/${n}`); }
  createIssue(body) { return this.req(`${this.r}/issues`, { method: 'POST', body }); }
  updateIssue(n, body) { return this.req(`${this.r}/issues/${n}`, { method: 'PATCH', body }); }

  requests() { return this.listAll(`${this.r}/issues?labels=app-request&state=all&per_page=100`); }

  comments(n) { return this.listAll(`${this.r}/issues/${n}/comments?per_page=100`); }
  addComment(n, body) { return this.req(`${this.r}/issues/${n}/comments`, { method: 'POST', body: { body } }); }
  updateComment(id, body) { return this.req(`${this.r}/issues/comments/${id}`, { method: 'PATCH', body: { body } }); }
  deleteComment(id) { return this.req(`${this.r}/issues/comments/${id}`, { method: 'DELETE' }); }

  labels() { return this.listAll(`${this.r}/labels?per_page=100`); }
  createLabel(body) { return this.req(`${this.r}/labels`, { method: 'POST', body }); }

  // GitHub renders (and sanitizes) Markdown exactly as github.com shows it.
  renderMarkdown(text) {
    return this.req('/markdown', { method: 'POST', body: { text, mode: 'gfm', context: this.repo }, accept: 'text/html', raw: true });
  }
}
