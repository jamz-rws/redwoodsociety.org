import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RolesGuide } from "./RolesGuide";

describe("RolesGuide", () => {
  it("renders a collapsed section with all roles and areas", () => {
    const html = renderToStaticMarkup(<RolesGuide />);
    expect(html).toContain("<section");
    expect(html).toContain("<details>");
    expect(html).not.toContain("<details open");
    expect(html).toContain("<summary>What each role can do</summary>");

    for (const label of ["Associate", "Member", "Leadership", "Admin"]) {
      expect(html).toContain(label);
    }
    for (const area of [
      "Announcements",
      "Feed",
      "Meetups",
      "Member profiles",
      "Chat listing",
      "Job board",
      "Amenities",
      "Membership",
      "Admin",
    ]) {
      expect(html).toContain(area);
    }
    expect(html).toContain(
      "Write includes read; a dash means no access. Everyone can edit their own name and password."
    );
    expect(html).not.toContain("(you)");
    expect(html).not.toContain('class="current-role"');
  });

  it("matches permissions from access.ts", () => {
    const html = renderToStaticMarkup(<RolesGuide />);
    const announcements = html.match(/<tr[^>]*><th scope="row">Announcements.*?<\/tr>/)?.[0];
    expect(announcements).toContain("<td>read</td><td>write</td><td>write</td><td>write</td>");

    const feed = html.match(/<tr[^>]*><th scope="row">Feed.*?<\/tr>/)?.[0];
    expect(feed).toContain("<td>read</td><td>write</td><td>write</td><td>write</td>");

    const meetups = html.match(/<tr[^>]*><th scope="row">Meetups.*?<\/tr>/)?.[0];
    expect(meetups).toContain("<td>write</td><td>write</td><td>write</td><td>write</td>");

    const profiles = html.match(/<tr[^>]*><th scope="row">Member profiles.*?<\/tr>/)?.[0];
    expect(profiles).toContain("Directory; leadership &amp; admins set titles");
    expect(profiles).toContain(
      '<td><span aria-label="No access">–</span></td><td>read</td><td>write</td><td>write</td>'
    );

    const admin = html.match(/<tr[^>]*><th scope="row">Admin.*?<\/tr>/)?.[0];
    expect(admin).toContain(
      '<td><span aria-label="No access">–</span></td><td><span aria-label="No access">–</span></td><td><span aria-label="No access">–</span></td><td>write</td>'
    );
  });

  it("highlights the current role when provided", () => {
    const html = renderToStaticMarkup(<RolesGuide currentRole="member" />);
    expect(html).toContain('class="current-role">Member<span class="role-you"> (you)</span></th>');
    expect(html.match(/class="current-role"/g)).toHaveLength(10);
  });
});
