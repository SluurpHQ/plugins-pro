// Pages's part of the browser SDK, `sluurp.pages`: there wherever this plugin's browser code is imported.
import { Sluurp, SluurpError } from "@sluurp/client";

/**
 * Pages: small apps made without a developer — an icon, a title, and one
 * table of rows. The rows are an ordinary collection (`page.collection`),
 * read and written with `sluurp.collection(page.collection)`.
 *
 *     const { items } = await sluurp.pages.list();
 *     const rows = await sluurp.collection(items[0].collection).listAll();
 */
Sluurp.extend("pages", function () {
  const client = this;
  const path = (id) => `/pages/${encodeURIComponent(id)}`;
  return {
    /** The pages one may read, and whether one may make one: `{ items, may: { create } }`. */
    list() {
      return client.send("/pages");
    },
    read(id) {
      return client.send(path(id));
    },
    /**
     * Pages the caller may read whose name, description or words have
     * `q`; each with the words around where it was found.
     */
    search(q) {
      return client.send("/pages/search", { query: { q } });
    },
    /** `{ name, icon, description, fields, read, edit, parent }`. */
    create(page) {
      return client.send("/pages", { method: "POST", body: page });
    },
    /** Any of `{ name, icon, description, fields, read, edit }`; `fields` is the whole list. */
    update(id, patch, { reason } = {}) {
      return client.send(path(id), { method: "PATCH", body: patch, reason });
    },
    /** The page and its rows. */
    remove(id) {
      return client.send(path(id), { method: "DELETE" });
    },
    /** A read-only link to the page, for anybody with it; a new token each time. Its maker's. */
    share(id) {
      return client.send(`${path(id)}/share`, { method: "POST", body: {} });
    },
    /**
     * A model's draft for the page from what was asked: blocks to add at
     * its end and rows for its tables. Proposed only — nothing is written.
     */
    payRow(id, table, row, field, back) {
      return client.send(
        `${path(id)}/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(row)}/pay/${encodeURIComponent(field)}`,
        { method: "POST", body: { back } },
      );
    },
    /**
     * The agent at work. With `onStep`, each step is told as it is taken
     * — the answer is read as a stream of JSON lines — and the answer
     * comes last; without, the answer comes when it is done.
     */
    async agent(id, prompt, { onStep, signal } = {}) {
      if (!onStep) return client.send(`${path(id)}/agent`, { method: "POST", body: { prompt } });
      const url = new URL(`${client.baseUrl}/api${path(id)}/agent`, location.href);
      if (client.project) url.searchParams.set("project", client.project);
      const headers = { "Content-Type": "application/json", Accept: "application/x-ndjson" };
      if (client.authStore.token) headers.Authorization = `Bearer ${client.authStore.token}`;
      if (client.app) headers["X-Sluurp-App"] = client.app;
      const lang = globalThis.document?.documentElement?.lang;
      if (lang) headers["Accept-Language"] = lang;
      const res = await fetch(url, { method: "POST", headers, body: JSON.stringify({ prompt }), signal });
      if (!res.ok || !res.body) {
        const parsed = await res.json().catch(() => null);
        throw new SluurpError(res.status, parsed, url.pathname);
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let at;
        while ((at = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, at).trim();
          buffer = buffer.slice(at + 1);
          if (!line) continue;
          const event = JSON.parse(line);
          if (event.type === "step") onStep(event.step);
          else if (event.type === "done") return { run: event.run, summary: event.summary, steps: event.steps, proposals: event.proposals };
          else if (event.type === "error") throw new SluurpError(502, { message: event.message }, url.pathname);
        }
      }
      throw new SluurpError(502, { message: "the agent stopped before it answered" }, url.pathname);
    },
    assist(id, text, action, { language = "", around = "" } = {}) {
      return client.send(`${path(id)}/assist`, { method: "POST", body: { text, action, language, around } });
    },
    /** What the agent was asked on a page and what came of it, oldest first. */
    agentRuns(id) {
      return client.send(`${path(id)}/agent/runs`);
    },
    /** That a run's proposals were applied (how many), or taken back. */
    markAgentRun(id, run, patch) {
      return client.send(`${path(id)}/agent/runs/${encodeURIComponent(run)}`, { method: "PATCH", body: patch });
    },
    /** Notes others wrote for the caller — answers, and notes on their pages — since a moment. */
    recentNotes(since = "") {
      return client.send(`/pages/notes/recent`, { query: { since } });
    },
    /** The notes on a page one may see: shared ones, and one's own. */
    notes(id) {
      return client.send(`${path(id)}/notes`);
    },
    addNote(id, note) {
      return client.send(`${path(id)}/notes`, { method: "POST", body: note });
    },
    updateNote(id, note, patch) {
      return client.send(`${path(id)}/notes/${encodeURIComponent(note)}`, { method: "PATCH", body: patch });
    },
    deleteNote(id, note) {
      return client.send(`${path(id)}/notes/${encodeURIComponent(note)}`, { method: "DELETE" });
    },
    /** A model's answer about words on the page; nothing is written. */
    ask(id, text, question = "", around = "") {
      return client.send(`${path(id)}/ask`, { method: "POST", body: { text, question, around } });
    },
    /** The draft becomes what readers see, with a word on what changed. */
    publish(id, changelog = "") {
      return client.send(`${path(id)}/publish`, { method: "POST", body: { changelog } });
    },
    /** Its changelog: each publish, newest first. */
    publishes(id) {
      return client.send(`${path(id)}/publishes`);
    },
    /** The page as it was published then. */
    publishedVersion(id, publish) {
      return client.send(`${path(id)}/publishes/${encodeURIComponent(publish)}`);
    },
    /** The draft becomes what was published then, to publish again. */
    restorePublished(id, publish) {
      return client.send(`${path(id)}/publishes/${encodeURIComponent(publish)}/restore`, { method: "POST" });
    },
    /** The caller has looked at it as it is: it is no longer new to them. */
    seen(id) {
      return client.send(`${path(id)}/seen`, { method: "POST", body: {} });
    },
    /** How the caller hears of pages by email: `off`, `now` or `daily`. */
    mail() {
      return client.send("/pages/mail");
    },
    setMail(mode) {
      return client.send("/pages/mail", { method: "PUT", body: { mode } });
    },
    /** The pages that link to this one by its name: `[[Name]]`. */
    backlinks(id) {
      return client.send(`${path(id)}/backlinks`);
    },
    /** The pages a page links to, in the order it links to them: a book's chapters. */
    chapters(id) {
      return client.send(`${path(id)}/chapters`);
    },
    /** The pages one may read and the links between them. */
    graph() {
      return client.send("/pages/graph");
    },
    /** The topics (`#maths`) in the pages one may read, most used first. */
    tags() {
      return client.send("/pages/tags");
    },
    /** The pages one may read that have a topic. */
    tagged(tag) {
      return client.send(`/pages/tags/${encodeURIComponent(tag)}`);
    },
    versions(id) {
      return client.send(`${path(id)}/versions`);
    },
    version(id, version) {
      return client.send(`${path(id)}/versions/${encodeURIComponent(version)}`);
    },
    restore(id, version, { reason } = {}) {
      return client.send(`${path(id)}/versions/${encodeURIComponent(version)}/restore`, { method: "POST", reason });
    },
    propose(id, prompt, mode = "add") {
      return client.send(`${path(id)}/propose`, { method: "POST", body: { prompt, mode } });
    },
    /** The link stops working. */
    unshare(id) {
      return client.send(`${path(id)}/share`, { method: "DELETE" });
    },
    /** A shared page by its link's token: words, tables and rows, read-only. */
    shared(token) {
      return client.send(`/shared/${encodeURIComponent(token)}`);
    },
    /** Another table for the page, with the page's rules; `{ collection, fields }`. */
    addTable(id, fields = []) {
      return client.send(`${path(id)}/tables`, { method: "POST", body: { fields } });
    },
    /** Take away a table the page grew, with its block; never its first. */
    removeTable(id, table) {
      return client.send(`${path(id)}/tables/${encodeURIComponent(table)}`, { method: "DELETE" });
    },
    /** A picture for the band across the top; answers the page. */
    async setCover(id, blob) {
      const url = new URL(`${client.baseUrl}/api${path(id)}/cover`, location.href);
      if (client.project) url.searchParams.set("project", client.project);
      const headers = { "Content-Type": blob.type || "application/octet-stream" };
      if (client.authStore.token) headers.Authorization = `Bearer ${client.authStore.token}`;
      if (client.app) headers["X-Sluurp-App"] = client.app;
      const res = await fetch(url, { method: "PUT", headers, body: blob });
      const parsed = await res.json().catch(() => null);
      if (!res.ok) throw new SluurpError(res.status, parsed, url.pathname);
      return parsed;
    },
    /**
     * The uploaded cover, as an object URL — an <img> cannot send the
     * sign-in, so it is fetched and wrapped. The caller revokes it.
     */
    async coverObjectUrl(id, version = "") {
      const url = new URL(`${client.baseUrl}/api${path(id)}/cover`, location.href);
      if (client.project) url.searchParams.set("project", client.project);
      if (version) url.searchParams.set("v", version);
      const headers = {};
      if (client.authStore.token) headers.Authorization = `Bearer ${client.authStore.token}`;
      const res = await fetch(url, { headers });
      if (!res.ok) throw new SluurpError(res.status, null, url.pathname);
      return URL.createObjectURL(await res.blob());
    },
    /** Put a picture on a page, for one of its boards: its id. */
    async putImage(id, blob) {
      const url = new URL(`${client.baseUrl}/api${path(id)}/images`, location.href);
      if (client.project) url.searchParams.set("project", client.project);
      const headers = { "Content-Type": blob.type || "image/png" };
      if (client.authStore.token) headers.Authorization = `Bearer ${client.authStore.token}`;
      const res = await fetch(url, { method: "POST", headers, body: blob });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new SluurpError(res.status, json, url.pathname);
      return json.id;
    },
    /** A board's picture, fetched with the sign-in (an <img> cannot send it). */
    async imageObjectUrl(id, image) {
      const url = new URL(`${client.baseUrl}/api${path(id)}/images/${encodeURIComponent(image)}`, location.href);
      if (client.project) url.searchParams.set("project", client.project);
      const headers = {};
      if (client.authStore.token) headers.Authorization = `Bearer ${client.authStore.token}`;
      const res = await fetch(url, { headers });
      if (!res.ok) throw new SluurpError(res.status, null, url.pathname);
      return URL.createObjectURL(await res.blob());
    },
    /** A shared page's uploaded cover: open, like the page. */
    sharedCoverUrl(token, version = "") {
      const url = new URL(`${client.baseUrl}/api/shared/${encodeURIComponent(token)}/cover`, location.href);
      if (client.project) url.searchParams.set("project", client.project);
      if (version) url.searchParams.set("v", version);
      return url.href;
    },
    /** A table's columns, the whole list. */
    updateTable(id, table, fields) {
      return client.send(`${path(id)}/tables/${encodeURIComponent(table)}`, { method: "PATCH", body: { fields } });
    },
  };
});
