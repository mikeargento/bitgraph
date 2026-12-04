import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import { source } from "@/lib/source";
import { getMDXComponents } from "@/components/mdx";
import { ShortLink } from "@/components/short-link";
import { OldAnchors } from "@/components/old-anchors";
import { SiteFoot } from "@/components/site-foot";
import Link from "next/link";

/**
 * A page of the site from content/docs. A one-segment address that is not a page is a short link
 * (bitgraph.ing/<the first characters of a record's digest>), which opens that record or says it was not found.
 */
export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug } = await params;
  const page = source.getPage(slug);
  if (!page) {
    if (slug?.length === 1) return <ShortLink code={slug[0]!} bare />;
    notFound();
  }
  const MDX = page.data.body;
  // How it works reads straight through: each of its pages ends with a link to the next one in the section's order.
  const how = source.getPageTree().children.find((n) => n.type === "folder" && n.index?.url === "/how");
  const order = how?.type === "folder" ? [{ name: "Overview", url: "/how" }, ...how.children.flatMap((n) => (n.type === "page" ? [{ name: String(n.name), url: n.url }] : []))] : [];
  const at = order.findIndex((o) => o.url === page.url);
  const next = at >= 0 ? order[at + 1] : undefined;
  return (
    <DocsPage toc={page.data.toc} full={page.data.full} tableOfContent={{ enabled: false }} tableOfContentPopover={{ enabled: false }} footer={{ enabled: false }}>
      {!slug?.length && <OldAnchors />}
      {/* A hyphenated word in a title never splits at its hyphen. A title of two sentences (Home's) puts the second on
          its own line on phones; from the md width up it is one line. */}
      <DocsTitle>
        {page.data.title.replace(/-/g, "\u2011").split(/(?<=\.) /).map((part, i) => (
          <span key={i}>{i > 0 && <> <br className="md:hidden" /></>}{part}</span>
        ))}
      </DocsTitle>
      {/* A line break in a description starts a new line. */}
      <DocsDescription className="whitespace-pre-line">{page.data.description}</DocsDescription>
      <DocsBody>
        <MDX components={getMDXComponents()} />
      </DocsBody>
      {next && <p className="next-link not-prose">Next: <Link href={next.url}>{next.name}</Link></p>}
      <SiteFoot />
    </DocsPage>
  );
}

export function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata({ params }: { params: Promise<{ slug?: string[] }> }): Promise<Metadata> {
  const { slug } = await params;
  const page = source.getPage(slug);
  if (!page) return { title: "Not found", robots: { index: false } };
  if (!slug?.length) return { title: { absolute: "BitGraph" }, description: `${page.data.title}. ${(page.data.description ?? "").replace(/\n+/g, " ")}` }; // search results show the headline too
  return { title: page.data.title, description: page.data.description };
}
