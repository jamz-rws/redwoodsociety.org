import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Member } from "./api";
import { Members } from "./Members";

const sampleMembers: Member[] = [
  { id: 1, username: "assoc", displayName: "Ada Associate", title: "", role: "associate" },
  { id: 2, username: "mem", displayName: "Mo Member", title: "", role: "member" },
  { id: 3, username: "lead", displayName: "Lee Leader", title: "Secretary", role: "leadership" },
  { id: 4, username: "adm", displayName: "Ari Admin", title: "President", role: "admin" },
];

function rowsByName(html: string): Record<string, string> {
  const list = html.match(/<ul class="members">([\s\S]*?)<\/ul>/)?.[1] ?? "";
  const items = list.match(/<li>[\s\S]*?<\/li>/g) ?? [];
  return Object.fromEntries(
    items.map((item) => [item.match(/<strong>(.*?)<\/strong>/)?.[1] ?? "", item])
  );
}

describe("Members", () => {
  const noop = async () => {};

  it("lets leadership set titles on every row without exposing admin-only actions", () => {
    const rows = rowsByName(
      renderToStaticMarkup(<Members me={sampleMembers[2]!} members={sampleMembers} reload={noop} />)
    );

    for (const name of ["Ada Associate", "Mo Member"]) {
      expect(rows[name]).toContain(`<summary>Manage ${name}</summary>`);
      expect(rows[name]).toContain("Change role");
      expect(rows[name]).toContain("Save title");
      expect(rows[name]).toContain("Make password reset link");
      expect(rows[name]).not.toContain("Remove account");
    }

    for (const name of ["Lee Leader", "Ari Admin"]) {
      expect(rows[name]).toContain(`<summary>Manage ${name}</summary>`);
      expect(rows[name]).toContain("Save title");
      expect(rows[name]).not.toContain("Change role");
      expect(rows[name]).not.toContain("Make password reset link");
      expect(rows[name]).not.toContain("Remove account");
      expect(rows[name]).not.toContain('class="actions"');
    }
  });

  it("hides all management controls from regular members", () => {
    const html = renderToStaticMarkup(
      <Members me={sampleMembers[1]!} members={sampleMembers} reload={noop} />
    );
    const list = html.match(/<ul class="members">([\s\S]*?)<\/ul>/)?.[1] ?? "";
    expect(list).not.toContain("<details>");
    expect(list).not.toContain("Manage ");
    expect(list).not.toContain("Save title");
  });

  it("shows all management controls on every row for admins", () => {
    const rows = rowsByName(
      renderToStaticMarkup(<Members me={sampleMembers[3]!} members={sampleMembers} reload={noop} />)
    );

    for (const member of sampleMembers) {
      const row = rows[member.displayName];
      expect(row).toContain("Change role");
      expect(row).toContain("Save title");
      expect(row).toContain("Make password reset link");
      expect(row).toContain("Remove account");
    }
  });
});
