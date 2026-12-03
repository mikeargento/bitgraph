import type { Metadata } from "next";
import { InquiryForm } from "@/components/inquiry-form";

/** Contact (2026-10-27): the same form as Licensing and Evaluate, posting the same way (/api/contact). */
export const metadata: Metadata = {
  title: "Contact",
  description: "Contact Argento Computing Inc., the company that built and runs BitGraph.",
};

export default function ContactPage() {
  return (
    <div className="frame home home-typing prose home-scroll docs-page tools-page sx-page">
      <h1>Contact</h1>
      <section className="home-section" aria-labelledby="c-h">
        {/* The gray line says who is being written to; the paragraph says what can be asked. Neither repeats the title. */}
        <h2 id="c-h">Argento Computing Inc., in Buffalo, New York, builds and runs BitGraph.</h2>
        <p>
          Questions about the technology, an integration, licensing, or anything else reach us directly. Nothing you send is published.
        </p>
        <InquiryForm topic="Contact" />
      </section>
    </div>
  );
}
