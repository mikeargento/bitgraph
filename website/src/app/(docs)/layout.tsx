import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { source } from "@/lib/source";

/** Every page of the site stands in this frame: the sidebar of every page at the left, and the page. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <DocsLayout
      tree={source.getPageTree()}
      nav={{ title: <span style={{ fontSize: 20, fontWeight: 600, letterSpacing: "-0.01em" }}>BitGraph</span>, url: "/" }}
      searchToggle={{ enabled: false }}
      themeSwitch={{ enabled: false }}
      // Every section of the sidebar is open, so the whole site is in view as one tree.
      sidebar={{ defaultOpenLevel: 1 }}
    >
      {children}
    </DocsLayout>
  );
}
