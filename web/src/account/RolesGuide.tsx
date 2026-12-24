import { areas, can, roles, type Area, type Role } from "../../../src/access";

const roleLabels: Record<Role, string> = {
  associate: "Associate",
  member: "Member",
  leadership: "Leadership",
  admin: "Admin",
};

const areaLabels: Record<Area, { name: string; detail?: string }> = {
  announcements: { name: "Announcements" },
  feed: { name: "Feed", detail: "Browse & subscribe; members post & edit" },
  meetups: { name: "Meetups", detail: "Ad-hoc hangout matcher & map" },
  profiles: { name: "Member profiles", detail: "Directory; leadership & admins set titles" },
  chats: { name: "Chat listing" },
  jobs: { name: "Job board" },
  amenities: { name: "Amenities" },
  membership: { name: "Membership", detail: "Invites, resets, associate ↔ member" },
  admin: { name: "Admin", detail: "Leadership & admin roles, remove accounts" },
};

function accessLabel(role: Role, area: Area): "write" | "read" | null {
  const user = { id: 0, role };
  if (can(user, "write", { type: area })) return "write";
  if (can(user, "read", { type: area })) return "read";
  return null;
}

export function RolesGuide({ currentRole }: { currentRole?: Role }) {
  return (
    <section className="roles-guide" aria-label="What each role can do">
      <details>
        <summary>What each role can do</summary>
        <div className="table-wrap">
          <table className="roles-table">
            <thead>
              <tr>
                <th scope="col">Area</th>
                {roles.map((role) => (
                  <th
                    key={role}
                    scope="col"
                    className={role === currentRole ? "current-role" : undefined}
                  >
                    {roleLabels[role]}
                    {role === currentRole && <span className="role-you"> (you)</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {areas.map((area) => {
                const { name, detail } = areaLabels[area];
                return (
                  <tr key={area}>
                    <th scope="row">
                      {name}
                      {detail !== undefined && <span className="hint">{detail}</span>}
                    </th>
                    {roles.map((role) => {
                      const label = accessLabel(role, area);
                      return (
                        <td
                          key={role}
                          className={role === currentRole ? "current-role" : undefined}
                        >
                          {label ?? <span aria-label="No access">–</span>}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="hint">
          Write includes read; a dash means no access. Everyone can edit their own name and
          password.
        </p>
      </details>
    </section>
  );
}
