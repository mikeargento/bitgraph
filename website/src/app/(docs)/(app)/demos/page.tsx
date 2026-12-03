import type { Metadata } from "next";
import Link from "next/link";
import { DropBox } from "@/components/drop-box";

/** Drop a file: the page's headline, then one plain drop box under it. A new file gets its BitGraph; a file that has one opens its proof. The demos have their own page, /examples. */
export const metadata: Metadata = {
  title: "Make a BitGraph",
  description: "A new file gets its BitGraph, a proof of its place in line. A file that has one opens its receipt.",
};


export default function DemosPage() {
  return (
    <div className="frame home home-typing prose home-scroll docs-page tools-page sx-page drop-page">
      <h1>Make a BitGraph</h1>
      <section className="home-section" aria-labelledby="try-h">
        <p className="home-kicker">Drop a file</p>
        <h2 id="try-h">Make or check a BitGraph.</h2>
        {/* The drop box: one plain target under the headline. */}
        <div className="page-box"><DropBox mode="make" hero /></div>
        {/* One quiet line under the box: what can be dropped, and the way to the main use. */}
        <p className="note drop-after">Any file works: a photo, a document, an instruction you just wrote. To make something from a token, see <Link href="/examples">Build with a token</Link>.</p>
      </section>
    </div>
  );
}
