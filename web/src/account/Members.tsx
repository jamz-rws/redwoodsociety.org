import { useId, useState } from "react";
import { areaForRole, can, roles, type Role } from "../../../src/access";
import { api, go, useAction, type Member } from "./api";
import { Field, Form, Notice } from "./form";
import { RolesGuide } from "./RolesGuide";

type Props = { me: Member; members: Member[]; reload: () => Promise<void> };
export type RoleFilter = Role | "all";

const roleLabels: Record<Role, string> = {
  associate: "Associate",
  member: "Member",
  leadership: "Leadership",
  admin: "Admin",
};

export function filterMembers(
  members: Member[],
  { name, role }: { name: string; role: RoleFilter }
): Member[] {
  const query = name.trim().toLowerCase();
  return members.filter((member) => {
    if (role !== "all" && member.role !== role) return false;
    if (query.length === 0) return true;
    return (
      member.displayName.toLowerCase().includes(query) ||
      member.username.toLowerCase().includes(query)
    );
  });
}

export function Members({ me, members, reload }: Props) {
  const manageable = roles.filter((role) => can(me, "write", { type: areaForRole(role) }));
  const canSetTitle = can(me, "write", { type: "profiles" });
  const [nameQuery, setNameQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const nameId = useId();
  const roleId = useId();

  const filtered = filterMembers(members, { name: nameQuery, role: roleFilter });
  const hasFilter = nameQuery.trim() !== "" || roleFilter !== "all";
  const noun = members.length === 1 ? "member" : "members";

  return (
    <>
      {manageable.length > 0 && <Invite roles={manageable} />}
      <RolesGuide currentRole={me.role} />
      <section>
        <h2>Everyone</h2>
        <div className="members-filters" role="search" aria-label="Filter members">
          <div className="field">
            <label htmlFor={nameId}>Name</label>
            <input
              id={nameId}
              type="search"
              placeholder="Search by name or username"
              value={nameQuery}
              onChange={(e) => setNameQuery(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={roleId}>Role</label>
            <select
              id={roleId}
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as RoleFilter)}
            >
              <option value="all">All roles</option>
              {roles.map((role) => (
                <option key={role} value={role}>
                  {roleLabels[role]}
                </option>
              ))}
            </select>
          </div>
          {hasFilter && (
            <button
              type="button"
              className="button"
              onClick={() => {
                setNameQuery("");
                setRoleFilter("all");
              }}
            >
              Clear
            </button>
          )}
        </div>
        <p className="hint members-count">
          {hasFilter
            ? `Showing ${filtered.length} of ${members.length} ${noun}`
            : `${members.length} ${noun}`}
        </p>
        {filtered.length === 0 ? (
          <p className="hint">
            {members.length === 0 ? "No members yet." : "No members match your filters."}
          </p>
        ) : (
          <ul className="members">
            {filtered.map((member) => (
              <li key={member.id}>
                <p>
                  <strong>{member.displayName}</strong>
                  {member.title !== "" && `, ${member.title}`}
                  <span className="hint">
                    {member.username} · {member.role}
                  </span>
                </p>
                {(manageable.includes(member.role) || canSetTitle) && (
                  <Manage me={me} member={member} roles={manageable} reload={reload} />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function Invite({ roles }: { roles: Role[] }) {
  const [url, setUrl] = useState<string>();
  return (
    <section>
      <h2>Invite someone</h2>
      <Form
        action="Make invite link"
        submit={async (field) => {
          setUrl(undefined);
          setUrl((await api.invite.mutate({ role: field("role") as Role })).url);
        }}
      >
        <RoleField roles={roles} />
      </Form>
      {url !== undefined && <OneTimeLink url={url} lasts="7 days" />}
    </section>
  );
}

function Manage({
  me,
  member,
  roles,
  reload,
}: Omit<Props, "members"> & { member: Member; roles: Role[] }) {
  const { busy, error, run } = useAction();
  const [url, setUrl] = useState<string>();
  const { id: userId, displayName } = member;
  const canManageAccount = roles.includes(member.role);
  const canSetTitle = can(me, "write", { type: "profiles" });
  const canRemove = can(me, "write", { type: "admin" });

  const reset = () =>
    run(async () => {
      setUrl(undefined);
      setUrl((await api.createReset.mutate({ userId })).url);
    });
  const remove = () => {
    if (!window.confirm(`Remove ${displayName}? This deletes the account.`)) return;
    void run(async () => {
      await api.removeMember.mutate({ userId });
      if (userId === me.id) go("/login/");
      else await reload();
    });
  };

  return (
    <details>
      <summary>Manage {displayName}</summary>
      {canManageAccount && (
        <Form
          action="Change role"
          submit={async (field) => {
            await api.setRole.mutate({ userId, role: field("role") as Role });
            await reload();
            return "Saved. A new role signs the person out.";
          }}
        >
          <RoleField roles={roles} selected={member.role} />
        </Form>
      )}
      {canSetTitle && (
        <Form
          action="Save title"
          submit={async (field) => {
            await api.setTitle.mutate({ userId, title: field("title") });
            await reload();
            return "Saved.";
          }}
        >
          <Field
            label="Title"
            name="title"
            required={false}
            maxLength={80}
            defaultValue={member.title}
            hint="Shown beside the name. It doesn't change what they can do."
          />
        </Form>
      )}
      {(canManageAccount || canRemove) && (
        <div className="actions">
          {canManageAccount && (
            <button className="button" aria-disabled={busy} onClick={() => void reset()}>
              Make password reset link
            </button>
          )}
          {canRemove && (
            <button className="button" aria-disabled={busy} onClick={remove}>
              Remove account
            </button>
          )}
        </div>
      )}
      <Notice error={error} />
      {url !== undefined && <OneTimeLink url={url} lasts="1 day" />}
    </details>
  );
}

function RoleField({ roles, selected }: { roles: Role[]; selected?: Role }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>Role</label>
      <select id={id} name="role" defaultValue={selected}>
        {roles.map((role) => (
          <option key={role}>{role}</option>
        ))}
      </select>
    </div>
  );
}

function OneTimeLink({ url, lasts }: { url: string; lasts: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(url).then(
      () => setCopied(true),
      () => setCopied(false)
    );
  return (
    <div className="form">
      <Field
        label="Link"
        name="link"
        readOnly
        value={url}
        onFocus={(e) => e.target.select()}
        hint={`Send it privately. It works once, for ${lasts}, and is not shown again.`}
      />
      <button type="button" className="button" onClick={() => void copy()}>
        Copy link
      </button>
      <Notice done={copied ? "Copied." : undefined} />
    </div>
  );
}
