const chai = require("chai");
const fs = require("fs");
const path = require("path");
chai.should();

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// Keys of one `map $seo_path $name { ... }` block in nginx.conf, minus the
// default. Values are ignored: the point is which paths have an entry.
function mapEntries(conf, name) {
  const block = new RegExp(
    String.raw`map \$seo_path \$${name} \{([^}]*)\}`
  ).exec(conf);
  if (!block) return null;
  const entries = {};
  for (const line of block[1].split("\n")) {
    const entry = /^\s*(\S+)\s+"(.*)";\s*$/.exec(line);
    if (entry) entries[entry[1]] = entry[2];
  }
  return entries;
}

describe("per-route head metadata", function () {
  const html = read("react_main/public/index.html");
  const conf = read("react_main/nginx.conf");
  const sitemap = read("react_main/public/sitemap.xml");
  const sitemapPaths = [...sitemap.matchAll(/<loc>https:\/\/ultimafia\.com([^<]*)<\/loc>/g)].map(
    (match) => match[1] || "/"
  );
  const titles = mapEntries(conf, "seo_title");
  const descriptions = mapEntries(conf, "seo_description");

  it("index.html asks nginx for a title, description and URL", function () {
    html.should.include("<title>__SEO_TITLE__</title>");
    html.should.include('name="description" content="__SEO_DESCRIPTION__"');
    html.should.include('rel="canonical" href="__SEO_URL__"');
    // The same three are repeated for link previews.
    html.should.include('property="og:title" content="__SEO_TITLE__"');
    html.should.include('property="og:description" content="__SEO_DESCRIPTION__"');
    html.should.include('property="og:url" content="__SEO_URL__"');
    html.should.include('property="twitter:title" content="__SEO_TITLE__"');
    html.should.include('property="twitter:description" content="__SEO_DESCRIPTION__"');
    html.should.include('property="twitter:url" content="__SEO_URL__"');
  });

  it("nginx swaps all three tokens, everywhere they appear", function () {
    conf.should.include("sub_filter_once off;");
    conf.should.include("sub_filter '__SEO_TITLE__' '$seo_title';");
    conf.should.include("sub_filter '__SEO_DESCRIPTION__' '$seo_description';");
    conf.should.include("sub_filter '__SEO_URL__' 'https://ultimafia.com$seo_path';");
  });

  it("the sitemap lists pages that each have their own title and description", function () {
    sitemapPaths.should.not.be.empty;
    sitemapPaths.should.include("/");
    const paths = sitemapPaths.filter((p) => p !== "/");
    paths.forEach((p) => {
      titles.should.have.property(p);
      descriptions.should.have.property(p);
    });
  });

  it("every title and description maps to a page the sitemap lists", function () {
    const listed = new Set(sitemapPaths);
    for (const name of ["seo_title", "seo_description"]) {
      const entries = mapEntries(conf, name);
      entries.should.have.property("default");
      Object.keys(entries)
        .filter((key) => key !== "default")
        .forEach((key) => listed.has(key).should.equal(true, `${name} has ${key}`));
    }
  });

  it("the titles nginx serves are the ones the pages set on mount", function () {
    const lobby = read("react_main/src/pages/Play/LobbyBrowser/LobbyBrowser.jsx");
    lobby.should.include(`document.title = "${titles.default}";`);
    const learn = read("react_main/src/pages/Learn/Games.jsx");
    learn.should.include(`"${titles["/learn/games"]}"`);
  });

  it("no title or description carries an unescaped quote or semicolon", function () {
    for (const entries of [titles, descriptions]) {
      Object.values(entries).forEach((value) => {
        value.should.not.include('"');
        value.should.not.include(";");
        value.should.not.be.empty;
      });
    }
  });
});
