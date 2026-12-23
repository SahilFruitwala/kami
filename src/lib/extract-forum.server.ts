/**
 * Forum threads (Discourse, XenForo, phpBB). The generic extractors find the
 * posts but not who wrote them: names, dates and like counts are dropped or
 * run into the text, and member statistics, notices, "Quote" buttons and lists
 * of other threads come along. These engines each render a post the same way on
 * every site, so we take the posts by their markup and label each one.
 *
 * Detection is by the engine's own markup, never the hostname: most forums run
 * on their own domain. A page that merely imitates it gains nothing, since the
 * result goes through the same sanitizer as everything else.
 */

type Doc = Document;

type ForumEngine = {
  name: string;
  matches: (document: Doc) => boolean;
  title: string;
  post: string;
  author: (post: Element) => string;
  date: string;
  body: string;
  /** Controls and decoration inside a post body. */
  junk: string;
  /** Emoticon images, replaced by the text they stand for (`:)`). */
  emoji: string;
};

const text = (el: Element | null | undefined) =>
  (el?.textContent || "").replace(/\s+/g, " ").trim();

const ENGINES: ForumEngine[] = [
  {
    // The server-rendered page. With JavaScript (a browser capture) Discourse
    // draws `.topic-post` instead, which Defuddle handles.
    name: "discourse",
    matches: (d) =>
      /^discourse\b/i.test(
        d.querySelector('meta[name="generator"]')?.getAttribute("content") || "",
      ) && Boolean(d.querySelector(".crawler-post .post")),
    title: "h1",
    post: ".crawler-post",
    author: (post) => text(post.querySelector('.creator [itemprop="name"]')),
    date: ".crawler-post-infos time[datetime]",
    body: ".post",
    junk: ".quote-controls, .quote .title img, .lightbox .meta, .onebox .site-icon, a.anchor",
    emoji: "img.emoji",
  },
  {
    name: "xenforo",
    matches: (d) => Boolean(d.querySelector("html#XF article.message--post")),
    title: "h1.p-title-value",
    post: "article.message--post",
    author: (post) => (post.getAttribute("data-author") || "").trim(),
    date: ".message-attribution time[datetime]",
    body: ".message-body .bbWrapper",
    junk: ".bbCodeBlock-expandLink, .js-expandLink",
    emoji: "img.smilie",
  },
  {
    name: "phpbb",
    matches: (d) => Boolean(d.querySelector("body#phpbb .post .postbody .content")),
    title: "h2.topic-title",
    post: ".post",
    author: (post) =>
      text(
        post.querySelector(
          ".author .username, .author .username-coloured, .postprofile .username, .postprofile .username-coloured",
        ),
      ),
    date: ".author time[datetime]",
    body: ".postbody .content",
    junk: ".codebox > p",
    emoji: "img.smilies",
  },
];

export type ForumExtract = {
  contentHtml: string;
  title: string;
  author: string;
  published: string;
};

function cleanBody(document: Doc, body: Element, engine: ForumEngine) {
  for (const el of Array.from(body.querySelectorAll(engine.junk))) el.remove();
  for (const img of Array.from(body.querySelectorAll(engine.emoji))) {
    img.replaceWith(document.createTextNode(img.getAttribute("alt") || ""));
  }
  // "Ada wrote:" is a <cite>, which the sanitizer unwraps into the quote's text.
  for (const cite of Array.from(body.querySelectorAll("blockquote cite"))) {
    const p = document.createElement("p");
    while (cite.firstChild) p.appendChild(cite.firstChild);
    cite.replaceWith(p);
  }
}

/** The thread's posts on this page, or null when it isn't one we know. */
export function extractForum(document: Doc): ForumExtract | null {
  const engine = ENGINES.find((e) => e.matches(document));
  if (!engine) return null;

  const root = document.createElement("div");
  let author = "";
  let published = "";
  let count = 0;
  for (const post of Array.from(document.querySelectorAll(engine.post))) {
    const body = post.querySelector(engine.body);
    if (!body || (!text(body) && !body.querySelector("img"))) continue;
    cleanBody(document, body, engine);

    const name = engine.author(post);
    const date = post.querySelector(engine.date)?.getAttribute("datetime")?.trim() || "";
    if (count === 0) {
      author = name;
      published = date;
    } else {
      root.appendChild(document.createElement("hr"));
    }
    const day = /^\d{4}-\d{2}-\d{2}/.exec(date)?.[0] ?? "";
    if (name || day) {
      const label = document.createElement("p");
      const strong = document.createElement("strong");
      strong.textContent = [name, day].filter(Boolean).join(" · ");
      label.appendChild(strong);
      root.appendChild(label);
    }
    const section = document.createElement("div");
    while (body.firstChild) section.appendChild(body.firstChild);
    root.appendChild(section);
    count += 1;
  }
  if (count === 0) return null;

  // Only this page was read: say so rather than let the thread look complete.
  const next = document.querySelector('link[rel="next"][href]')?.getAttribute("href");
  if (next) {
    const p = document.createElement("p");
    const em = document.createElement("em");
    const a = document.createElement("a");
    a.setAttribute("href", next);
    a.textContent = "Read the next page";
    em.appendChild(document.createTextNode("This thread continues. "));
    em.appendChild(a);
    p.appendChild(em);
    root.appendChild(document.createElement("hr"));
    root.appendChild(p);
  }

  return {
    contentHtml: root.innerHTML,
    title: text(document.querySelector(engine.title)),
    author,
    published,
  };
}
