import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  buildPageReport,
  describeRefusal,
  registerFetchPage,
  tidyPageText,
  trimStructuredData,
} from "../../tools/fetch-page.ts";

/**
 * Calls fetch_page the way the harness does, over MCP, and returns its text and whether it failed.
 */
async function callFetchPage(url: string): Promise<{ text: string; isError: boolean }> {
  const server = new McpServer({ name: "test", version: "0" });
  registerFetchPage(server);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    const result = await client.callTool({ name: "fetch_page", arguments: { url } });
    const content = result.content as Array<{ text: string }>;
    return { text: content[0]!.text, isError: Boolean(result.isError) };
  } finally {
    await client.close();
  }
}

test("refuses links that aren't http or https", async () => {
  for (const link of ["file:///etc/passwd", "ftp://example.com/file", "not a link"]) {
    const result = await callFetchPage(link);
    assert.equal(result.isError, true, link);
    assert.match(result.text, /Only http and https/);
  }
});

test("never connects to this machine or the home network, by IP or by name", async () => {
  let requestsReceived = 0;
  const server = http.createServer((_request, response) => {
    requestsReceived++;
    response.end("<p>secret</p>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    for (const link of [
      `http://127.0.0.1:${port}/`,
      `http://localhost:${port}/`, // a name that points at this machine
      `http://[::1]:${port}/`,
      `http://[::ffff:127.0.0.1]:${port}/`,
      "http://0.0.0.0/",
      "http://10.0.0.1/",
      "http://192.168.1.1/",
      "http://100.64.0.1/", // carrier-grade NAT, also Tailscale
      "http://169.254.169.254/latest/meta-data/", // cloud metadata
      "http://[fd12:3456::1]/",
    ]) {
      const result = await callFetchPage(link);
      assert.equal(result.isError, true, link);
      assert.match(result.text, /private network/, link);
    }
    assert.equal(requestsReceived, 0);
  } finally {
    server.close();
  }
});

const productPage = `<!doctype html>
<html lang="en"><head><title>Trail Shoe | Shoe Shop</title>
<meta name="description" content="A light trail running shoe.">
<meta property="og:site_name" content="Shoe Shop">
<script type="application/ld+json">
{"@context":"https://schema.org","@graph":[
  {"@type":"WebSite","@id":"#site","name":"Shoe Shop","url":"https://shop.example"},
  {"@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","name":"Shoes"}]},
  {"@type":"Product","name":"Trail Shoe","image":"https://shop.example/shoe.jpg",
   "brand":{"@type":"Brand","name":"Peak"},
   "offers":{"@type":"Offer","price":"120.00","priceCurrency":"USD","url":"https://shop.example/buy"}}
]}
</script></head>
<body>
<nav><a href="/">Home</a> <a href="/about">About</a></nav>
<article>
  <h1>Trail Shoe</h1>
  <p>Built for long days on rough ground, this shoe is light and grippy, with a roomy toe box for the downhills.</p>
  <p>The sole uses a sticky rubber that holds on wet rock, and the upper dries fast after a creek crossing.</p>
  <h2>Sizing</h2>
  <ul><li>Runs half a size small.</li><li>Wide fit available.</li></ul>
  <p><img src="shoe.jpg" alt="shoe"></p>
</article>
<footer>Copyright Shoe Shop</footer>
</body></html>`;

test("trims structured data to the page's subject: no site boilerplate, images, links or IDs", () => {
  const raw = [
    { "@type": "WebSite", name: "Shoe Shop" },
    {
      "@type": "Product",
      "@id": "#p",
      name: "Trail Shoe",
      image: "x.jpg",
      sameAs: ["https://a"],
      offers: { price: "120.00", url: "https://shop.example/buy" },
    },
    { "@type": "ImageObject", contentUrl: "https://shop.example/shoe.jpg" },
  ];
  assert.deepEqual(trimStructuredData(raw), [{ "@type": "Product", name: "Trail Shoe", offers: { price: "120.00" } }]);
  assert.equal(trimStructuredData([{ "@type": "WebSite", name: "Blog" }]), undefined);
});

test("the report goes title, details, structured data, then the main text", async () => {
  const report = await buildPageReport("https://shop.example/shoe", productPage);
  const markers = [
    "# Trail Shoe",
    "Link: https://shop.example/shoe",
    "Description: A light trail running shoe.",
    "## Structured details",
    "## Page text",
  ];
  const positions = markers.map((marker) => report.indexOf(marker));
  assert.ok(
    positions.every((position, index) => position >= 0 && (index === 0 || position > positions[index - 1]!)),
    String(positions),
  );

  assert.match(report, /"name":"Trail Shoe"/);
  assert.match(report, /"price":"120.00"/);
  assert.doesNotMatch(report, /WebSite|BreadcrumbList|shoe\.jpg|shop\.example\/buy/);
  assert.match(report, /light and grippy/);
  assert.match(report, /Runs half a size small/);
  assert.doesNotMatch(report, /Copyright/);
});

test("a recipe's ingredients come before long steps, and ratings and nutrition come last", () => {
  const trimmed = trimStructuredData({
    "@type": "Recipe",
    aggregateRating: { ratingValue: "4.8" },
    nutrition: { calories: "310" },
    review: [{ reviewBody: "Loved these!" }],
    recipeInstructions: ["Mix.", "Bake."],
    author: { name: "Charlotte" },
    recipeIngredient: ["2 cups flour"],
    name: "Rolls",
  });
  assert.deepEqual(Object.keys(trimmed as object), [
    "@type",
    "name",
    "recipeIngredient",
    "recipeInstructions",
    "author",
    "nutrition",
    "aggregateRating",
  ]);
});

test("a recipe with very long steps still shows its ingredients", async () => {
  const recipe = {
    "@type": "Recipe",
    name: "Rolls",
    recipeInstructions: ["Knead the dough again. ".repeat(3_000)],
    recipeIngredient: ["2 cups bread flour"],
  };
  const html = `<html><head><title>Rolls</title><script type="application/ld+json">${JSON.stringify(recipe)}</script></head><body><article><p>Soft rolls for the weekend.</p></article></body></html>`;
  assert.match(await buildPageReport("https://example.com/rolls", html), /2 cups bread flour/);
});

test("links inside a sentence lose their address, links on their own line keep it", () => {
  const text = [
    'A [curry](https://en.wikipedia.org/wiki/Curry "Curry") from [Moti Mahal](https://en.wikipedia.org/wiki/Moti_Mahal_\\(restaurant\\) "Moti Mahal (restaurant)") in Delhi.[^1]',
    "",
    "![](https://example.com/step.gif)",
    "[](https://example.com/shop)",
    "",
    "- [Pasta Carbonara](https://example.com/carbonara)",
    "- Flour (about 2 cups) [see note]",
  ].join("\n");
  assert.equal(
    tidyPageText(text),
    "A curry from Moti Mahal in Delhi.[^1]\n\n- [Pasta Carbonara](https://example.com/carbonara)\n- Flour (about 2 cups) [see note]",
  );
});

test("links in a list of headings keep their address, the way blogs list their posts", () => {
  const text =
    "- ### [New post](https://example.com/new-post)\n\n  About [caching](https://example.com/caching) and more.";
  assert.equal(tidyPageText(text), "- ### [New post](https://example.com/new-post)\n\n  About caching and more.");
});

test("a blog's front page keeps the links to its posts", async () => {
  const posts = ["one", "two", "three"]
    .map(
      (name) =>
        `<li><h3><a href="/posts/${name}"><span>Post ${name}</span></a></h3><p>What post ${name} is about, in a full sentence.</p></li>`,
    )
    .join("");
  const page = `<html><head><title>Blog</title></head><body><main><h2><a href="#latest">Latest</a></h2><ul>${posts}</ul></main></body></html>`;
  const report = await buildPageReport("https://example.com/blog", page);
  for (const name of ["one", "two", "three"])
    assert.ok(report.includes(`[Post ${name}](https://example.com/posts/${name})`), report);
  assert.doesNotMatch(report, /#latest/);
});

test("the report cuts long pages down", async () => {
  const longPage = `<html><head><title>Long</title></head><body><article>${"<p>Lots of words in this paragraph. </p>".repeat(3_000)}</article></body></html>`;
  const report = await buildPageReport("https://example.com/long", longPage);
  assert.ok(report.length < 25_000, String(report.length));
  assert.match(report, /the rest was cut/);
});

test("tells the model not to get around sites that block automated readers", () => {
  assert.match(
    describeRefusal(429, { "x-vercel-mitigated": "challenge" }),
    /blocks automated readers.*don't try other sites/s,
  );
  assert.match(describeRefusal(403), /blocks automated readers/);
  assert.match(describeRefusal(404), /no page at that link/);
  assert.match(describeRefusal(500), /HTTP 500/);
});
